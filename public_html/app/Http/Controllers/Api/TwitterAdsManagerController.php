<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Integrations\IntegrationManager;
use App\Integrations\Providers\TwitterAdsIntegration;
use App\Models\Ad;
use App\Models\AdCampaign;
use App\Models\AdSet;
use App\Models\Integration;
use App\Models\Organization;
use App\Services\AiCampaignService;
use App\Services\TwitterAdsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Backend for the /twitter-ads-manager tab — X (Twitter)'s counterpart to
 * LinkedInAdsManagerController, and structured identically: connection + ad-account
 * endpoints, a mirror of the ad account on X (campaigns, status, insights, delete),
 * AI drafting, and createCampaign().
 *
 * Unlike LinkedIn, createCampaign() builds the FULL hierarchy: campaign → line item
 * → location targeting → promoted post (or promoted account for FOLLOWERS). The
 * "creative" is an existing post of the advertiser, picked from promotable-posts or
 * pasted as a URL.
 *
 * Everything is created PAUSED — nothing spends until the user launches it.
 */
class TwitterAdsManagerController extends Controller
{
    /** Cache key prefix for the org's ad-account list. */
    private const ACCOUNTS_CACHE_PREFIX = 'twitter_ads:accounts:';

    private const OBJECTIVES = 'REACH,ENGAGEMENTS,WEBSITE_CLICKS,VIDEO_VIEWS';

    public function __construct(
        private readonly TwitterAdsService $ads,
        private readonly IntegrationManager $manager,
    ) {}

    // ── Connection (the twitter_ads integration) ────────────────────────────

    /** Connection status + the ad accounts it can operate on. ?refresh=1 re-syncs from X. */
    public function status(Request $request): JsonResponse
    {
        $conn = $this->connection();

        if ($conn === null) {
            return response()->json(['connected' => false]);
        }

        $accounts = $this->adAccounts($request->boolean('refresh'));
        $conn     = $this->connection() ?? $conn; // the sync may have updated settings

        return response()->json([
            'connected'          => true,
            'has_ads_connection' => true,
            'connections'        => [[
                'id' => $conn->id, 'name' => $conn->name, 'type' => $conn->identifier,
            ]],
            'ad_accounts'      => $accounts,
            'selected_account' => $this->selectedAccountId(),
            'ads_api_error'    => ($conn->additional_settings ?? [])['ads_api_error'] ?? null,
        ]);
    }

    /** Pick the ad account this tab operates on. */
    public function selectAccount(Request $request): JsonResponse
    {
        $data = $request->validate(['ad_account_id' => ['required', 'string']]);
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect X (Twitter) Ads first.');

        $account = $this->findAccount($data['ad_account_id']);
        abort_if($account === null, 422, 'That ad account is not available on the connected X (Twitter) Ads login.');
        abort_if(! empty($account['disabled']), 422, 'That ad account belongs to a disabled connection. Re-enable it on the Integrations page first.');

        $settings = $conn->additional_settings ?? [];
        $settings['selected_ad_account_id'] = $data['ad_account_id'];
        $conn->update(['additional_settings' => $settings]);

        return response()->json(['selected_account' => $data['ad_account_id']]);
    }

    /** Disconnect the dedicated paid-ads (twitter_ads) connection. */
    public function disconnect(): JsonResponse
    {
        $this->connection()?->delete();
        Cache::forget(self::ACCOUNTS_CACHE_PREFIX.$this->currentOrg()->id);

        return response()->json(['message' => 'X (Twitter) Ads disconnected.']);
    }

    // ── Mirror of the ad account on X ───────────────────────────────────────

    /**
     * Live campaigns on the ad account, straight from X (includes campaigns created
     * at ads.x.com). ?ad_account_id= overrides the org's selected account.
     */
    public function campaigns(Request $request): JsonResponse
    {
        $data = $request->validate(['ad_account_id' => ['nullable', 'string']]);

        [$conn, $adAccountId] = $this->connectionAndAccount($data['ad_account_id'] ?? null);

        try {
            return response()->json([
                'ad_account_id' => $adAccountId,
                'campaigns'     => $this->ads->campaigns($conn, $adAccountId),
            ]);
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /**
     * Pause or launch a campaign on X (by its campaign id).
     *
     * Campaigns created from this tab also have their line item created PAUSED, so a
     * launch activates that line item first — otherwise the campaign would be "on"
     * with nothing able to deliver. Campaigns made at ads.x.com are left as the user
     * configured them there; only the campaign switch is flipped.
     */
    public function setStatus(Request $request, string $campaignId): JsonResponse
    {
        $data = $request->validate([
            'status'        => ['required', 'in:ACTIVE,PAUSED'],
            'ad_account_id' => ['nullable', 'string'],
        ]);

        [$conn, $adAccountId] = $this->connectionAndAccount($data['ad_account_id'] ?? null);

        $local = $this->localCampaigns($campaignId);

        try {
            if ($data['status'] === 'ACTIVE') {
                $lineItemIds = AdSet::whereIn('ad_campaign_id', $local->pluck('id'))
                    ->whereNotNull('remote_id')
                    ->where('status', '!=', 'ACTIVE')
                    ->pluck('remote_id');

                foreach ($lineItemIds as $lineItemId) {
                    $this->ads->setLineItemStatus($conn, $adAccountId, (string) $lineItemId, 'ACTIVE');
                }
                AdSet::whereIn('ad_campaign_id', $local->pluck('id'))
                    ->whereIn('remote_id', $lineItemIds)
                    ->update(['status' => 'ACTIVE']);
            }

            $this->ads->setCampaignStatus($conn, $adAccountId, $campaignId, $data['status']);
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }

        // Mirror onto the local row so the two views can't disagree.
        AdCampaign::where('organization_id', $this->currentOrg()->id)
            ->where('provider', 'twitter')
            ->where('remote_id', $campaignId)
            ->update(['status' => $data['status']]);

        return response()->json(['id' => $campaignId, 'status' => $data['status']]);
    }

    /** Last-30-day performance metrics for a campaign on X (empty when it never delivered). */
    public function insights(Request $request, string $campaignId): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            return response()->json($this->ads->insights($conn, $adAccountId, $campaignId));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /**
     * "Delete": X's Ads MCP (the only Ads access the Ads Starter plan gives) has no
     * campaign delete, so the campaign is paused on X and the user finishes the
     * removal at ads.x.com. The local rows are kept, mirrored as PAUSED.
     */
    public function destroy(Request $request, string $campaignId): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            $this->ads->deleteCampaign($conn, $adAccountId, $campaignId);
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }

        $this->localCampaigns($campaignId)->each(fn (AdCampaign $campaign) => $campaign->update(['status' => 'PAUSED']));

        return response()->json([
            'status'  => 'PAUSED',
            'message' => 'Campaign paused on X. X does not let apps delete campaigns, so delete it at ads.x.com to remove it completely.',
        ]);
    }

    // ── Create-form lookups ─────────────────────────────────────────────────

    /** Active funding instruments of the ad account (what a campaign is billed to). */
    public function fundingInstruments(Request $request): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            return response()->json($this->ads->fundingInstruments($conn, $adAccountId));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /** The account's recent published posts — what a campaign can promote. */
    public function promotablePosts(Request $request): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            return response()->json($this->ads->promotablePosts($conn, $adAccountId));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /** Country search for location targeting (?q=). */
    public function locations(Request $request): JsonResponse
    {
        $data = $request->validate(['q' => ['required', 'string', 'min:2', 'max:60']]);
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect X (Twitter) Ads first.');

        try {
            return response()->json($this->ads->searchLocations($conn, $data['q']));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    // ── AI drafting ─────────────────────────────────────────────────────────

    /**
     * Draft a campaign spec with Claude from a natural-language brief. Returns the
     * spec for the user to review/edit — nothing is created on X here.
     */
    public function aiDraft(Request $request, AiCampaignService $ai): JsonResponse
    {
        abort_unless($ai->enabled(), 422, 'AI campaign drafting is not configured. Add ANTHROPIC_API_KEY to the server environment.');

        $data = $request->validate(['prompt' => ['required', 'string', 'min:10', 'max:2000']]);

        $account = $this->findAccount((string) $this->selectedAccountId());

        $context = array_filter([
            'account_currency' => $account['currency'] ?? null,
            'account_timezone' => $account['timezone'] ?? null,
        ]);

        try {
            return response()->json($ai->draftTwitterCampaign($data['prompt'], $context));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    // ── Create ──────────────────────────────────────────────────────────────

    /**
     * Create campaign → line item → location targeting → promoted post on X, all
     * PAUSED. Local rows: AdCampaign (campaign id), AdSet (line item id), Ad
     * (promoted tweet / promoted account id).
     */
    public function createCampaign(Request $request): JsonResponse
    {
        $org  = $this->currentOrg();
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect X (Twitter) Ads before creating a campaign.');

        $data = $request->validate([
            'name'                  => ['required', 'string', 'max:255'],
            'objective'             => ['required', 'in:'.self::OBJECTIVES],
            'ad_account_id'         => ['nullable', 'string'],
            'funding_instrument_id' => ['required', 'string', 'max:64'],
            'daily_budget'          => ['required', 'numeric', 'min:1'],
            'total_budget'          => ['nullable', 'numeric', 'gte:daily_budget'],
            'start_date'            => ['nullable', 'date'],
            'end_date'              => array_merge(
                ['nullable', 'date', 'after_or_equal:today'],
                $request->filled('start_date') ? ['after_or_equal:start_date'] : [],
            ),
            // targeting: X location keys from the locations lookup
            'countries'             => ['nullable', 'array', 'max:50'],
            'countries.*'           => ['string', 'max:64'],
            // the post to promote (not needed for FOLLOWERS)
            'tweet_id'              => ['nullable', 'string', 'regex:/^\d{5,25}$/'],
            'tweet_url'             => ['nullable', 'string', 'max:500'],
        ]);

        $adAccountId = $data['ad_account_id'] ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $account = $this->findAccount($adAccountId);
        abort_if($account === null, 422, 'That ad account is not available on the connected X (Twitter) Ads login.');
        abort_if(! empty($account['disabled']), 422, 'This ad account belongs to a disabled connection. Re-enable it on the Integrations page to create campaigns on it.');

        // X's Ads MCP can't promote an account, so every objective promotes a post.
        $isFollowers = false;

        $tweetId = $data['tweet_id'] ?? null;
        if (! $tweetId && ! empty($data['tweet_url'])) {
            $tweetId = $this->tweetIdFromUrl($data['tweet_url']);
            abort_if($tweetId === null, 422, 'That does not look like an X post URL (expected something like https://x.com/user/status/123…).');
        }
        abort_if(! $isFollowers && ! $tweetId, 422, 'Pick a post to promote, or paste the URL of one of your posts.');

        $promotedUserId = null;

        $start = isset($data['start_date']) ? Carbon::parse($data['start_date'], 'UTC')->startOfDay() : null;
        // End date is inclusive in the form → exclusive midnight after it on X.
        $end   = isset($data['end_date']) ? Carbon::parse($data['end_date'], 'UTC')->addDay()->startOfDay() : null;

        $locations   = array_values(array_unique(array_filter($data['countries'] ?? [])));
        $dailyMinor  = (int) round(((float) $data['daily_budget']) * 100);
        $totalMinor  = isset($data['total_budget']) ? (int) round(((float) $data['total_budget']) * 100) : null;

        // Persist the local hierarchy first (PAUSED).
        $campaign = AdCampaign::create([
            'organization_id'       => $org->id,
            'integration_id'        => $conn->id,
            'ad_account_id'         => $adAccountId,
            'provider'              => 'twitter',
            'name'                  => $data['name'],
            'objective'             => $data['objective'],
            'buying_type'           => 'AUCTION',
            'daily_budget'          => $dailyMinor,
            'lifetime_budget'       => $totalMinor,
            'bid_strategy'          => 'AUTO',
            'special_ad_categories' => [],
            'status'                => 'PAUSED',
        ]);

        $set = AdSet::create([
            'ad_campaign_id'      => $campaign->id,
            'organization_id'     => $org->id,
            'name'                => $data['name'].' — Line item',
            'optimization_goal'   => $data['objective'],
            'bid_strategy'        => 'AUTO',
            'publisher_platforms' => ['ALL_ON_TWITTER'],
            'targeting'           => ['locations' => $locations],
            'start_time'          => $start,
            'end_time'            => $end,
            'status'              => 'PAUSED',
        ]);

        $ad = Ad::create([
            'ad_set_id'       => $set->id,
            'organization_id' => $org->id,
            'name'            => $data['name'].($isFollowers ? ' — Promoted account' : ' — Promoted post'),
            'creative'        => array_filter([
                'tweet_id'         => $tweetId,
                'tweet_url'        => $data['tweet_url'] ?? null,
                'promoted_user_id' => $promotedUserId,
            ]),
            'status'          => 'PAUSED',
        ]);

        try {
            $this->ads->createCampaign($conn, $campaign, [
                'funding_instrument_id' => $data['funding_instrument_id'],
                'total_budget_minor'    => $totalMinor,
                'start_time'            => $start,
                'end_time'              => $end,
                'locations'             => $locations,
                'tweet_id'              => $tweetId,
                'promoted_user_id'      => $promotedUserId,
                'ad_set'                => $set,
                'ad'                    => $ad,
            ]);
        } catch (\Throwable $e) {
            $campaign->update(['error' => $e->getMessage()]);

            return response()->json([
                'message'  => $e->getMessage(),
                'campaign' => $campaign->fresh(['adSets.ads']),
            ], 422);
        }

        return response()->json($campaign->fresh(['adSets.ads']), 201);
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    /** Post id from an x.com / twitter.com status URL, or a bare numeric id. */
    private function tweetIdFromUrl(string $url): ?string
    {
        $url = trim($url);
        if (preg_match('/^\d{5,25}$/', $url)) {
            return $url;
        }
        if (preg_match('~(?:x|twitter)\.com/(?:[^/]+|i/web)/status(?:es)?/(\d{5,25})~i', $url, $m)) {
            return $m[1];
        }

        return null;
    }

    /** Local rows created from this tab for a remote campaign id. */
    private function localCampaigns(string $campaignId): \Illuminate\Database\Eloquent\Collection
    {
        return AdCampaign::where('organization_id', $this->currentOrg()->id)
            ->where('provider', 'twitter')
            ->where('remote_id', $campaignId)
            ->get();
    }

    /**
     * The live connection + the account to act on, or a 422.
     *
     * @return array{0:Integration,1:string}
     */
    private function connectionAndAccount(?string $requested): array
    {
        $adAccountId = $requested ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect X (Twitter) Ads first.');

        return [$conn, $adAccountId];
    }

    /** The dedicated paid-ads connection for this org. */
    private function connection(): ?Integration
    {
        return Integration::where('organization_id', $this->currentOrg()->id)
            ->where('identifier', 'twitter_ads')
            ->first();
    }

    /**
     * The ad accounts the connection can operate on. Re-read from X at most every
     * 5 minutes (or on ?refresh=1); a failed read keeps the stored list and records
     * the reason in additional_settings.ads_api_error.
     *
     * @return array<int,array<string,mixed>>
     */
    private function adAccounts(bool $fresh = false): array
    {
        $key = self::ACCOUNTS_CACHE_PREFIX.$this->currentOrg()->id;
        if ($fresh) {
            Cache::forget($key);
        }

        return Cache::remember($key, 300, function () {
            $conn     = $this->connection();
            $provider = $this->manager->get('twitter_ads');

            if ($conn === null || ! $provider instanceof TwitterAdsIntegration) {
                return [];
            }

            try {
                $this->ads->ensureFreshToken($conn);
                $conn = $provider->syncAdAccounts($conn);
            } catch (\Throwable $e) {
                // e.g. the refresh token was revoked — keep the stored list, surface why.
                $settings = $conn->additional_settings ?? [];
                $settings['ads_api_error'] = $e->getMessage();
                $conn->update(['additional_settings' => $settings]);
            }

            $accounts = ($conn->additional_settings ?? [])['ad_accounts'] ?? [];

            return collect($accounts)
                ->map(fn (array $a) => $a + [
                    'integration_id'  => $conn->id,
                    'connection_name' => $conn->name,
                    'connection_type' => $conn->identifier,
                    'disabled'        => (bool) $conn->disabled,
                ])
                ->values()
                ->all();
        });
    }

    /** The matching ad account (incl. its `disabled` flag), or null. */
    private function findAccount(string $adAccountId): ?array
    {
        return collect($this->adAccounts())->first(
            fn (array $a) => (string) ($a['id'] ?? '') === $adAccountId
                || (string) ($a['account_id'] ?? '') === $adAccountId,
        );
    }

    /** The org's selected ad account. */
    private function selectedAccountId(): ?string
    {
        return ($this->connection()?->additional_settings ?? [])['selected_ad_account_id'] ?? null;
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');

        return $org;
    }
}
