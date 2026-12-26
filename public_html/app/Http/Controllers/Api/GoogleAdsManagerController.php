<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Integrations\IntegrationManager;
use App\Integrations\Providers\GoogleAdsIntegration;
use App\Models\Ad;
use App\Models\AdCampaign;
use App\Models\AdSet;
use App\Models\Integration;
use App\Models\Organization;
use App\Services\AiCampaignService;
use App\Services\GoogleAdsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

/**
 * Backend for the /google-ads-manager tab — branded in-app as the "Google Ads
 * Manager". Google Ads's counterpart to TikTokAdsManagerController: no separate
 * in-app campaign-builder page, so everything the tab needs lives here —
 * connection + ad-account endpoints, a read/write mirror of the customer account
 * on Google Ads (campaigns, status, insights, delete — including campaigns created
 * directly in Google Ads), AI drafting, and createCampaign().
 *
 * Supports all four Google Ads campaign types: VIDEO (promotes an existing
 * YouTube video — no upload), SEARCH (keywords + responsive search ad), DISPLAY
 * (responsive display ad with hosted image URLs), and PERFORMANCE_MAX (asset
 * group + asset-group assets, no ad group). createCampaign() validates and routes
 * by the required `campaign_type` field. Campaigns are created PAUSED — nothing
 * spends until the user launches them.
 *
 * Only the dedicated `google_ads` connection can own Google Ads customer accounts
 * (the organic `youtube` connection is a completely separate Google API/OAuth
 * scope and can never see them), so there is no list of candidate logins to try.
 */
class GoogleAdsManagerController extends Controller
{
    /** Cache key prefix for the org's Google Ads customer account list. */
    private const ACCOUNTS_CACHE_PREFIX = 'google_ads:accounts:';

    public function __construct(
        private readonly GoogleAdsService $ads,
        private readonly IntegrationManager $manager,
    ) {}

    // ── Connection (the google_ads integration) ─────────────────────────────

    /** Connection status + the Google Ads customer accounts it can access. */
    public function status(Request $request): JsonResponse
    {
        $conn = $this->connection();

        if ($conn === null) {
            return response()->json(['connected' => false]);
        }

        return response()->json([
            'connected'          => true,
            'has_ads_connection' => true,
            'connections'        => [[
                'id' => $conn->id, 'name' => $conn->name, 'type' => $conn->identifier,
            ]],
            'ad_accounts'      => $this->adAccounts($request->boolean('refresh')),
            'selected_account' => $this->selectedAccountId(),
        ]);
    }

    /** Pick the Google Ads customer account this tab operates on. */
    public function selectAccount(Request $request): JsonResponse
    {
        $data = $request->validate(['ad_account_id' => ['required', 'string']]);
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect Google Ads first.');

        $account = $this->findAccount($data['ad_account_id']);
        abort_if($account === null, 422, 'That ad account is not available on the connected Google Ads login.');
        abort_if(! empty($account['disabled']), 422, 'That ad account belongs to a disabled connection. Re-enable it on the Integrations page first.');

        $settings = $conn->additional_settings ?? [];
        $settings['selected_ad_account_id'] = $data['ad_account_id'];
        $conn->update(['additional_settings' => $settings]);

        return response()->json(['selected_account' => $data['ad_account_id']]);
    }

    /** Disconnect the dedicated paid-ads (google_ads) connection. */
    public function disconnect(): JsonResponse
    {
        $this->connection()?->delete();
        Cache::forget(self::ACCOUNTS_CACHE_PREFIX.$this->currentOrg()->id);

        return response()->json(['message' => 'Google Ads disconnected.']);
    }

    // ── Mirror of the customer account on Google Ads ────────────────────────

    /**
     * Live campaigns on the customer account, straight from Google Ads (includes
     * campaigns created directly in Google Ads). ?ad_account_id= overrides the
     * org's selected account.
     */
    public function campaigns(Request $request): JsonResponse
    {
        $data = $request->validate(['ad_account_id' => ['nullable', 'string']]);

        $adAccountId = $data['ad_account_id'] ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect Google Ads first.');

        try {
            return response()->json([
                'ad_account_id' => $adAccountId,
                'campaigns'     => $this->ads->campaigns($conn, $adAccountId),
            ]);
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /** Pause or launch a campaign that lives on Google Ads (by its Google Ads campaign id). */
    public function setStatus(Request $request, string $campaignId): JsonResponse
    {
        $data = $request->validate([
            'status'        => ['required', 'in:ACTIVE,PAUSED'],
            'ad_account_id' => ['nullable', 'string'],
        ]);

        [$conn, $adAccountId] = $this->connectionAndAccount($data['ad_account_id'] ?? null);

        try {
            $this->ads->setCampaignStatus($conn, $adAccountId, $campaignId, $data['status']);
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }

        // Mirror onto the local row when this campaign was created from here, so the
        // two views can't disagree. Campaigns made directly in Google Ads have no
        // local row — nothing to update, which is fine.
        AdCampaign::where('organization_id', $this->currentOrg()->id)
            ->where('provider', 'google_ads')
            ->where('remote_id', $campaignId)
            ->update(['status' => $data['status']]);

        return response()->json(['id' => $campaignId, 'status' => $data['status']]);
    }

    /** Performance metrics for a campaign on Google Ads (empty object when it never delivered). */
    public function insights(Request $request, string $campaignId): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            return response()->json($this->ads->insights($conn, $adAccountId, $campaignId));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /** Delete a campaign on Google Ads (Google Ads objects can't be hard-deleted — set REMOVED). */
    public function destroy(Request $request, string $campaignId): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            $this->ads->setCampaignStatus($conn, $adAccountId, $campaignId, 'DELETED');
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }

        // Soft-delete the local mirror row, if this campaign was created from here.
        AdCampaign::where('organization_id', $this->currentOrg()->id)
            ->where('provider', 'google_ads')
            ->where('remote_id', $campaignId)
            ->get()
            ->each(function (AdCampaign $campaign) {
                $campaign->adSets()->each(function (AdSet $s) {
                    $s->ads()->delete();
                    $s->delete();
                });
                $campaign->delete();
            });

        return response()->json(['message' => 'Campaign deleted.']);
    }

    // ── AI drafting ─────────────────────────────────────────────────────────

    /**
     * Draft a campaign spec with Claude from a natural-language brief. Returns the
     * spec for the user to review/edit — nothing is created on Google Ads here.
     * The only context passed is the ad account currency (needed to interpret
     * budgets).
     */
    public function aiDraft(Request $request, AiCampaignService $ai): JsonResponse
    {
        abort_unless($ai->enabled(), 422, 'AI campaign drafting is not configured. Add ANTHROPIC_API_KEY to the server environment.');

        $data = $request->validate(['prompt' => ['required', 'string', 'min:10', 'max:2000']]);

        $account = $this->findAccount((string) $this->selectedAccountId());

        $context = array_filter([
            'account_currency' => $account['currency'] ?? null,
        ]);

        try {
            return response()->json($ai->draftGoogleAdsCampaign($data['prompt'], $context));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    // ── Create ──────────────────────────────────────────────────────────────

    /**
     * Create a full campaign (campaign → ad group/asset group → ad/asset-group
     * assets), PAUSED, on Google Ads. Validates and routes by the required
     * `campaign_type` field (VIDEO|SEARCH|DISPLAY|PERFORMANCE_MAX) — the pipeline
     * AI drafts are created through too, the same role AdsController@store plays
     * for the Meta tab's drafting.
     */
    public function createCampaign(Request $request): JsonResponse
    {
        $org  = $this->currentOrg();
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect Google Ads before creating a campaign.');

        $type = strtoupper((string) $request->input('campaign_type'));
        abort_unless(in_array($type, ['VIDEO', 'SEARCH', 'DISPLAY', 'PERFORMANCE_MAX'], true), 422,
            'campaign_type must be one of VIDEO, SEARCH, DISPLAY, PERFORMANCE_MAX.');

        $data = $request->validate(array_merge([
            'name'             => ['required', 'string', 'max:160'],
            'campaign_type'    => ['required', 'string', 'in:VIDEO,SEARCH,DISPLAY,PERFORMANCE_MAX'],
            'ad_account_id'    => ['nullable', 'string'],
            'daily_budget'     => ['required', 'numeric', 'min:1'],
            'final_url'        => ['required', 'url'],
            // targeting — kept for parity with the other providers' create payloads,
            // even though Google Ads geo/language targeting is not wired up on the
            // ad-group create call yet (v1 scope: account-default geo/language).
            'locations'        => ['nullable', 'array'],
            'locations.*.key'  => ['required_with:locations', 'string'],
            'locations.*.name' => ['nullable', 'string'],
            'countries'        => ['nullable', 'array'],
            'countries.*'      => ['string', 'size:2'],
            'languages'        => ['nullable', 'array'],
            'languages.*'      => ['string', 'max:10'],
            'start_time'       => ['nullable', 'date'],
            'end_time'         => ['nullable', 'date', 'after:start_time'],
        ], $this->typeValidationRules($type)));

        $adAccountId = $data['ad_account_id'] ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $account = $this->findAccount($adAccountId);
        abort_if($account === null, 422, 'That ad account is not available on the connected Google Ads login.');
        abort_if(! empty($account['disabled']), 422, 'This ad account belongs to a disabled connection. Re-enable it on the Integrations page to create campaigns on it.');

        $budgetMinor = (int) round(((float) $data['daily_budget']) * 100);

        $targeting = array_filter([
            'locations' => $data['locations'] ?? null,
            'countries' => $data['countries'] ?? null,
            'languages' => $data['languages'] ?? null,
            'cpv_bid'   => $data['cpv_bid'] ?? null,
            'cpc_bid'   => $data['cpc_bid'] ?? null,
            'keywords'  => $data['keywords'] ?? null,
            // PERFORMANCE_MAX needs final_url at asset-GROUP creation time (before
            // the "ad" row exists), so it's carried on the ad set's targeting too.
            'final_url' => $type === 'PERFORMANCE_MAX' ? $data['final_url'] : null,
        ], fn ($v) => $v !== null && $v !== []);

        $creative = array_filter([
            'video_id'             => $data['video_id'] ?? null,
            'headlines'            => $data['headlines'] ?? null,
            'descriptions'         => $data['descriptions'] ?? null,
            'long_headline'        => $data['long_headline'] ?? null,
            'business_name'        => $data['business_name'] ?? null,
            'marketing_image_url'  => $data['marketing_image_url'] ?? null,
            'logo_image_url'       => $data['logo_image_url'] ?? null,
            'final_url'            => $data['final_url'],
            'call_to_action'       => $data['call_to_action'] ?? ($type === 'VIDEO' ? 'LEARN_MORE' : null),
        ], fn ($v) => $v !== null && $v !== []);

        $billingEvent     = match ($type) {
            'VIDEO'   => 'CPV',
            'SEARCH', 'DISPLAY', 'PERFORMANCE_MAX' => 'CLICKS',
        };
        $optimizationGoal = match ($type) {
            'VIDEO'           => 'VIDEO_VIEW',
            'SEARCH'          => 'CLICKS',
            'DISPLAY'         => 'CLICKS',
            'PERFORMANCE_MAX' => 'CONVERSIONS',
        };
        $bidStrategy = match ($type) {
            'VIDEO'           => 'TARGET_CPV',
            'SEARCH', 'DISPLAY' => 'MANUAL_CPC',
            'PERFORMANCE_MAX' => 'MAXIMIZE_CONVERSION_VALUE',
        };

        // Persist the local hierarchy first (PAUSED).
        $campaign = AdCampaign::create([
            'organization_id'       => $org->id,
            'integration_id'        => $conn->id,
            'ad_account_id'         => $adAccountId,
            'provider'              => 'google_ads',
            'name'                  => $data['name'],
            'objective'             => $type,
            'buying_type'           => 'AUCTION',
            'daily_budget'          => $budgetMinor,
            'bid_strategy'          => $bidStrategy,
            'special_ad_categories' => [],
            'status'                => 'PAUSED',
        ]);

        $groupLabel = $type === 'PERFORMANCE_MAX' ? ' — Asset group' : ' — Ad group';

        $set = AdSet::create([
            'ad_campaign_id'    => $campaign->id,
            'organization_id'   => $org->id,
            'name'              => $data['name'].$groupLabel,
            'billing_event'     => $billingEvent,
            'optimization_goal' => $optimizationGoal,
            'bid_strategy'      => $bidStrategy,
            'targeting'         => $targeting,
            'start_time'        => isset($data['start_time']) ? \Illuminate\Support\Carbon::parse($data['start_time']) : null,
            'end_time'          => isset($data['end_time']) ? \Illuminate\Support\Carbon::parse($data['end_time']) : null,
            'status'            => 'PAUSED',
        ]);

        $ad = Ad::create([
            'ad_set_id'       => $set->id,
            'organization_id' => $org->id,
            'name'            => $data['name'].' — Ad',
            'creative'        => $creative,
            'status'          => 'PAUSED',
        ]);

        // Push to Google Ads, recording any failure on the campaign.
        try {
            $this->ads->createCampaign($conn, $campaign);

            $set->setRelation('campaign', $campaign->fresh());
            $this->ads->createAdSet($conn, $set);

            $ad->setRelation('adSet', $set->fresh()->setRelation('campaign', $campaign->fresh()));
            $this->ads->createAd($conn, $ad);
        } catch (\Throwable $e) {
            $campaign->update(['error' => $e->getMessage()]);

            return response()->json([
                'message'  => $e->getMessage(),
                'campaign' => $campaign->fresh(['adSets.ads']),
            ], 422);
        }

        return response()->json($campaign->fresh(['adSets.ads']), 201);
    }

    /**
     * Type-specific validation rules layered on top of createCampaign()'s shared
     * rules. Google enforces a minimum of 3 headlines / 2 descriptions for a
     * Responsive Search Ad — validated here so a bad payload gets a clear 422
     * instead of an opaque Google Ads API error.
     *
     * @return array<string,array<int,mixed>>
     */
    private function typeValidationRules(string $type): array
    {
        return match ($type) {
            'VIDEO' => [
                'video_id'       => ['required', 'string', 'size:11'], // YouTube video ids are always 11 chars
                'headlines'      => ['required', 'array', 'min:1', 'max:5'],
                'headlines.*'    => ['string', 'max:30'],
                'descriptions'   => ['required', 'array', 'min:1', 'max:5'],
                'descriptions.*' => ['string', 'max:90'],
                'call_to_action' => ['nullable', 'string', 'max:40'],
                'cpv_bid'        => ['nullable', 'numeric', 'min:0'],
            ],
            'SEARCH' => [
                'keywords'             => ['required', 'array', 'min:1', 'max:20'],
                'keywords.*.text'      => ['required', 'string', 'max:80'],
                'keywords.*.match_type' => ['required', 'string', 'in:BROAD,PHRASE,EXACT'],
                'headlines'            => ['required', 'array', 'min:3', 'max:15'],
                'headlines.*'          => ['string', 'max:30'],
                'descriptions'         => ['required', 'array', 'min:2', 'max:4'],
                'descriptions.*'       => ['string', 'max:90'],
                'cpc_bid'              => ['nullable', 'numeric', 'min:0'],
            ],
            'DISPLAY' => [
                'headlines'            => ['required', 'array', 'min:1', 'max:5'],
                'headlines.*'          => ['string', 'max:30'],
                'long_headline'        => ['required', 'string', 'max:90'],
                'descriptions'         => ['required', 'array', 'min:1', 'max:5'],
                'descriptions.*'       => ['string', 'max:90'],
                'business_name'        => ['required', 'string', 'max:25'],
                'marketing_image_url'  => ['required', 'url'],
                'logo_image_url'       => ['required', 'url'],
                'cpc_bid'              => ['nullable', 'numeric', 'min:0'],
            ],
            'PERFORMANCE_MAX' => [
                'headlines'            => ['required', 'array', 'min:3', 'max:5'],
                'headlines.*'          => ['string', 'max:30'],
                'long_headline'        => ['required', 'string', 'max:90'],
                'descriptions'         => ['required', 'array', 'min:2', 'max:5'],
                'descriptions.*'       => ['string', 'max:90'],
                'business_name'        => ['required', 'string', 'max:25'],
                'marketing_image_url'  => ['required', 'url'],
                'logo_image_url'       => ['required', 'url'],
            ],
            default => [],
        };
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    /**
     * The live connection + the account to act on, or a 422. Every mirror endpoint
     * needs exactly this pair.
     *
     * @return array{0:Integration,1:string}
     */
    private function connectionAndAccount(?string $requested): array
    {
        $adAccountId = $requested ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect Google Ads first.');

        return [$conn, $adAccountId];
    }

    /** The dedicated paid-ads connection for this org. */
    private function connection(): ?Integration
    {
        return Integration::where('organization_id', $this->currentOrg()->id)
            ->where('identifier', 'google_ads')
            ->first();
    }

    /**
     * The Google Ads customer accounts the connection can access. Cached briefly
     * to avoid refetching per request.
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
            $provider = $this->manager->get('google_ads');

            if ($conn === null || ! $provider instanceof GoogleAdsIntegration) {
                return [];
            }

            try {
                $fresh    = $provider->ensureFreshToken($conn);
                $accounts = $provider->fetchAdAccounts($fresh->access_token);
            } catch (\Throwable) {
                // Fall back to whatever was stored at connect time, so a transient API
                // failure doesn't make the UI claim there are no ad accounts.
                $accounts = ($conn->additional_settings ?? [])['ad_accounts'] ?? [];
            }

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

    /** The matching customer account (incl. its `disabled` flag), or null. */
    private function findAccount(string $adAccountId): ?array
    {
        return collect($this->adAccounts())->first(
            fn (array $a) => (string) ($a['id'] ?? '') === $adAccountId
                || (string) ($a['account_id'] ?? '') === $adAccountId,
        );
    }

    /** The org's selected Google Ads customer account. */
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
