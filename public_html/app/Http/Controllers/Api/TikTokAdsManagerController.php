<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Integrations\IntegrationManager;
use App\Integrations\Providers\TikTokAdsIntegration;
use App\Models\Ad;
use App\Models\AdCampaign;
use App\Models\AdSet;
use App\Models\Integration;
use App\Models\Organization;
use App\Services\AiCampaignService;
use App\Services\TikTokAdsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Backend for the /tiktok-ads-manager tab — TikTok's counterpart to the Meta
 * AdsManagerController.
 *
 * Deliberately narrower than the Meta ads feature, which is split across two
 * controllers because it has two pages: AdsController powers the in-app campaign
 * builder at /ads, and AdsManagerController powers the /ads-manager mirror. TikTok
 * has no /ads-style builder page, so everything it needs lives here:
 *
 *   - connection + ad-account endpoints the tab's header uses
 *   - a read/write mirror of the advertiser account on TikTok (campaigns, status,
 *     insights, delete) — including campaigns created inside TikTok Ads Manager itself
 *   - AI drafting, and createCampaign() which those drafts are created through
 *
 * Campaigns are created PAUSED — nothing spends until the user launches them.
 *
 * Simpler than the Meta equivalent in one way: only the dedicated `tiktok_ads`
 * connection can own advertiser accounts (the organic `tiktok` connection lives on a
 * different TikTok platform entirely and can never see them), so there is no list of
 * candidate logins to try in turn.
 */
class TikTokAdsManagerController extends Controller
{
    /** Cache key prefix for the org's advertiser list. */
    private const ACCOUNTS_CACHE_PREFIX = 'tiktok_ads:accounts:';

    public function __construct(
        private readonly TikTokAdsService $ads,
        private readonly IntegrationManager $manager,
    ) {}

    // ── Connection (the tiktok_ads integration) ─────────────────────────────

    /** Connection status + the advertiser accounts it authorized. */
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

    /** Pick the advertiser account this tab operates on. */
    public function selectAccount(Request $request): JsonResponse
    {
        $data = $request->validate(['ad_account_id' => ['required', 'string']]);
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect TikTok Ads first.');

        $account = $this->findAccount($data['ad_account_id']);
        abort_if($account === null, 422, 'That ad account is not available on the connected TikTok Ads login.');
        abort_if(! empty($account['disabled']), 422, 'That ad account belongs to a disabled connection. Re-enable it on the Integrations page first.');

        $settings = $conn->additional_settings ?? [];
        $settings['selected_ad_account_id'] = $data['ad_account_id'];
        $conn->update(['additional_settings' => $settings]);

        return response()->json(['selected_account' => $data['ad_account_id']]);
    }

    /** Disconnect the dedicated paid-ads (tiktok_ads) connection. */
    public function disconnect(): JsonResponse
    {
        $this->connection()?->delete();
        Cache::forget(self::ACCOUNTS_CACHE_PREFIX.$this->currentOrg()->id);

        return response()->json(['message' => 'TikTok Ads disconnected.']);
    }

    // ── Mirror of the advertiser account on TikTok ──────────────────────────

    /**
     * Live campaigns on the advertiser account, straight from TikTok (includes
     * campaigns created inside TikTok Ads Manager itself). ?ad_account_id=
     * overrides the org's selected account.
     */
    public function campaigns(Request $request): JsonResponse
    {
        $data = $request->validate(['ad_account_id' => ['nullable', 'string']]);

        $adAccountId = $data['ad_account_id'] ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect TikTok Ads first.');

        try {
            return response()->json([
                'ad_account_id' => $adAccountId,
                'campaigns'     => $this->ads->campaigns($conn, $adAccountId),
            ]);
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /** Pause or launch a campaign that lives on TikTok (by its TikTok campaign id). */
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
        // two views can't disagree. Campaigns made inside TikTok Ads Manager have no
        // local row — nothing to update, which is fine.
        AdCampaign::where('organization_id', $this->currentOrg()->id)
            ->where('provider', 'tiktok')
            ->where('remote_id', $campaignId)
            ->update(['status' => $data['status']]);

        return response()->json(['id' => $campaignId, 'status' => $data['status']]);
    }

    /** Performance metrics for a campaign on TikTok (empty object when it never delivered). */
    public function insights(Request $request, string $campaignId): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            return response()->json($this->ads->insights($conn, $adAccountId, $campaignId));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /** Delete a campaign on TikTok (it stops delivering and leaves the list). */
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
            ->where('provider', 'tiktok')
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
     * spec for the user to review/edit — nothing is created on TikTok here. The
     * only context passed is the ad account currency/country (needed to interpret
     * budgets and default targeting).
     */
    public function aiDraft(Request $request, AiCampaignService $ai): JsonResponse
    {
        abort_unless($ai->enabled(), 422, 'AI campaign drafting is not configured. Add ANTHROPIC_API_KEY to the server environment.');

        $data = $request->validate(['prompt' => ['required', 'string', 'min:10', 'max:2000']]);

        $account = $this->findAccount((string) $this->selectedAccountId());

        $context = array_filter([
            'account_currency' => $account['currency'] ?? null,
            'account_country'  => $account['country'] ?? null,
        ]);

        try {
            return response()->json($ai->draftTikTokCampaign($data['prompt'], $context));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /**
     * TikTok identities available to the ad account — for the identity picker in the
     * AI review card. This is TikTok's counterpart to Meta's Page picker: an ad must
     * run as one of these accounts.
     */
    public function identities(Request $request): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            return response()->json($this->ads->identities($conn, $adAccountId));
        } catch (\Throwable) {
            // No identities permission / none created yet — the picker stays empty and
            // createCampaign() surfaces a precise error.
            return response()->json([]);
        }
    }

    // ── Create ──────────────────────────────────────────────────────────────

    /**
     * Create a full campaign (campaign → ad group → ad), PAUSED, on TikTok.
     *
     * The pipeline AI drafts are created through — the same role AdsController@store
     * plays for the Meta tab's drafting.
     */
    public function createCampaign(Request $request): JsonResponse
    {
        $org  = $this->currentOrg();
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect TikTok Ads before creating a campaign.');

        $data = $request->validate([
            'name'              => ['required', 'string', 'max:160'],
            'objective'         => ['required', 'in:REACH,TRAFFIC,VIDEO_VIEWS,ENGAGEMENT,LEAD_GENERATION,WEB_CONVERSIONS,APP_PROMOTION'],
            'budget_strategy'   => ['nullable', 'in:campaign,adset'],
            'ad_account_id'     => ['nullable', 'string'],
            'daily_budget'      => ['required', 'numeric', 'min:20'], // TikTok's floor is ~$20/day
            'optimization_goal' => ['nullable', 'string', 'max:50'],
            'billing_event'     => ['nullable', 'string', 'max:50'],
            // targeting
            'locations'         => ['nullable', 'array'],
            'locations.*.key'   => ['required_with:locations', 'string'],
            'locations.*.name'  => ['nullable', 'string'],
            // ISO alpha-2 fallback, resolved to TikTok location ids server-side. This is
            // what AI-drafted campaigns use, since Claude can only produce country codes.
            'countries'         => ['nullable', 'array'],
            'countries.*'       => ['string', 'size:2'],
            'age_groups'        => ['nullable', 'array'],
            'age_groups.*'      => ['string', 'in:AGE_13_17,AGE_18_24,AGE_25_34,AGE_35_44,AGE_45_54,AGE_55_100'],
            'gender'            => ['nullable', 'in:GENDER_MALE,GENDER_FEMALE,GENDER_UNLIMITED'],
            'languages'         => ['nullable', 'array'],
            'languages.*'       => ['string', 'max:10'],
            'start_time'        => ['nullable', 'date'],
            'end_time'          => ['nullable', 'date', 'after:start_time'],
            // creative
            'identity_id'       => ['nullable', 'string'],
            'identity_type'     => ['nullable', 'string', 'max:40'],
            'video_id'          => ['nullable', 'string'],
            'image_ids'         => ['nullable', 'array'],
            'image_ids.*'       => ['string'],
            'ad_text'           => ['required', 'string', 'max:100'], // TikTok caps ad text at 100 chars
            'call_to_action'    => ['nullable', 'string', 'max:40'],
            'landing_page_url'  => ['required', 'url'],
            'display_name'      => ['nullable', 'string', 'max:40'],
        ]);

        $adAccountId = $data['ad_account_id'] ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $account = $this->findAccount($adAccountId);
        abort_if($account === null, 422, 'That ad account is not available on the connected TikTok Ads login.');
        abort_if(! empty($account['disabled']), 422, 'This ad account belongs to a disabled connection. Re-enable it on the Integrations page to create campaigns on it.');

        $budgetMinor = (int) round(((float) $data['daily_budget']) * 100);

        // Where the budget lives: on the campaign (default) or the ad group.
        $budgetStrategy = $data['budget_strategy'] ?? 'campaign';
        $campaignBudget = $budgetStrategy === 'campaign' ? $budgetMinor : null;
        $adSetBudget    = $budgetStrategy === 'adset'    ? $budgetMinor : null;

        [$optimizationGoal, $billingEvent] = $this->goalsFor(
            $data['objective'],
            $data['optimization_goal'] ?? null,
            $data['billing_event'] ?? null,
        );

        // Prefer explicitly picked locations; else resolve the ISO country codes.
        $locationIds = collect($data['locations'] ?? [])->pluck('key')->filter()->values()->all();
        if (empty($locationIds) && ! empty($data['countries'])) {
            $locationIds = $this->ads->countryLocationIds($conn, $adAccountId, $data['countries']);
            abort_if(
                empty($locationIds),
                422,
                'None of the requested countries are available for targeting on this TikTok ad account.',
            );
        }

        $targeting = array_filter([
            'location_ids'   => $locationIds,
            'age_groups'     => $data['age_groups'] ?? null,
            'gender'         => $data['gender'] ?? null,
            'languages'      => $data['languages'] ?? null,
            'promotion_type' => 'WEBSITE',
        ], fn ($v) => $v !== null && $v !== []);

        $creative = array_filter([
            'identity_id'      => $data['identity_id'] ?? null,
            'identity_type'    => $data['identity_type'] ?? null,
            'ad_format'        => ! empty($data['video_id']) ? 'SINGLE_VIDEO' : 'SINGLE_IMAGE',
            'video_id'         => $data['video_id'] ?? null,
            'image_ids'        => $data['image_ids'] ?? null,
            'ad_text'          => $data['ad_text'],
            'call_to_action'   => $data['call_to_action'] ?? 'LEARN_MORE',
            'landing_page_url' => $data['landing_page_url'],
            'display_name'     => $data['display_name'] ?? null,
        ], fn ($v) => $v !== null && $v !== []);

        // Persist the local hierarchy first (PAUSED).
        $campaign = AdCampaign::create([
            'organization_id'       => $org->id,
            'integration_id'        => $conn->id,
            'ad_account_id'         => $adAccountId,
            'provider'              => 'tiktok',
            'name'                  => $data['name'],
            'objective'             => $data['objective'],
            'buying_type'           => 'AUCTION',
            'daily_budget'          => $campaignBudget,
            'bid_strategy'          => $campaignBudget !== null ? 'BID_TYPE_NO_BID' : null,
            'special_ad_categories' => [],
            'status'                => 'PAUSED',
        ]);

        $set = AdSet::create([
            'ad_campaign_id'    => $campaign->id,
            'organization_id'   => $org->id,
            'name'              => $data['name'].' — Ad group',
            'daily_budget'      => $adSetBudget,
            'billing_event'     => $billingEvent,
            'optimization_goal' => $optimizationGoal,
            'bid_strategy'      => 'BID_TYPE_NO_BID',
            'targeting'         => $targeting,
            'start_time'        => isset($data['start_time']) ? Carbon::parse($data['start_time']) : null,
            'end_time'          => isset($data['end_time']) ? Carbon::parse($data['end_time']) : null,
            'status'            => 'PAUSED',
        ]);

        $ad = Ad::create([
            'ad_set_id'       => $set->id,
            'organization_id' => $org->id,
            'name'            => $data['name'].' — Ad',
            'creative'        => $creative,
            'status'          => 'PAUSED',
        ]);

        // Push to TikTok, recording any failure on the campaign.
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

    // ── helpers ─────────────────────────────────────────────────────────────

    /**
     * Pick an optimization goal + billing event compatible with the objective.
     * TikTok rejects mismatches (e.g. CLICK with a REACH objective), so an
     * incompatible request falls back to the objective's default pair.
     *
     * @return array{0:string,1:string} [optimization_goal, billing_event]
     */
    private function goalsFor(string $objective, ?string $requestedGoal, ?string $requestedBilling): array
    {
        // objective => [[allowed goals...], default billing event]
        $map = [
            'REACH'           => [['REACH'], 'CPM'],
            'TRAFFIC'         => [['CLICK', 'LANDING_PAGE_VIEW'], 'CPC'],
            'VIDEO_VIEWS'     => [['VIDEO_VIEW', 'ENGAGED_VIEW'], 'CPV'],
            'ENGAGEMENT'      => [['ENGAGEMENT', 'FOLLOWERS', 'PROFILE_VISITS'], 'CPC'],
            'LEAD_GENERATION' => [['LEAD_GENERATION', 'CONVERT'], 'OCPM'],
            'WEB_CONVERSIONS' => [['CONVERT', 'VALUE'], 'OCPM'],
            'APP_PROMOTION'   => [['INSTALL', 'IN_APP_EVENT'], 'OCPM'],
        ];

        [$goals, $defaultBilling] = $map[$objective] ?? [['REACH'], 'CPM'];

        $goal    = ($requestedGoal && in_array($requestedGoal, $goals, true)) ? $requestedGoal : $goals[0];
        $billing = ($requestedBilling && in_array($requestedBilling, ['CPC', 'CPM', 'OCPM', 'CPV'], true))
            ? $requestedBilling
            : $defaultBilling;

        return [$goal, $billing];
    }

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
        abort_if($conn === null, 422, 'Connect TikTok Ads first.');

        return [$conn, $adAccountId];
    }

    /** The dedicated paid-ads connection for this org. */
    private function connection(): ?Integration
    {
        return Integration::where('organization_id', $this->currentOrg()->id)
            ->where('identifier', 'tiktok_ads')
            ->first();
    }

    /**
     * The advertiser accounts the connection authorized. Cached briefly to avoid
     * refetching per request.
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
            $provider = $this->manager->get('tiktok_ads');

            if ($conn === null || ! $provider instanceof TikTokAdsIntegration) {
                return [];
            }

            try {
                $accounts = $provider->fetchAdAccounts($conn->access_token);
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

    /** The matching advertiser account (incl. its `disabled` flag), or null. */
    private function findAccount(string $adAccountId): ?array
    {
        return collect($this->adAccounts())->first(
            fn (array $a) => (string) ($a['id'] ?? '') === $adAccountId
                || (string) ($a['account_id'] ?? '') === $adAccountId,
        );
    }

    /** The org's selected advertiser account. */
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
