<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Integrations\IntegrationManager;
use App\Integrations\Providers\LinkedInAdsIntegration;
use App\Models\AdCampaign;
use App\Models\Integration;
use App\Models\Organization;
use App\Services\AiCampaignService;
use App\Services\LinkedInAdsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

/**
 * Backend for the /linkedin-ads-manager tab — LinkedIn's counterpart to
 * TikTokAdsManagerController, and structured identically: connection + ad-account
 * endpoints, a mirror of the ad account on LinkedIn (campaigns, status, insights,
 * delete), AI drafting, and createCampaign() which those drafts create through.
 *
 * Campaigns are created PAUSED — nothing spends until the user launches them.
 *
 * One LinkedIn-specific gap, kept deliberately: createCampaign() builds the campaign
 * group + campaign but NOT the creative (LinkedIn creatives require an organization
 * page and a sponsored post), so the ad itself is attached inside LinkedIn Campaign
 * Manager — the deep-link popup this tab already has.
 */
class LinkedInAdsManagerController extends Controller
{
    /** Cache key prefix for the org's ad-account list. */
    private const ACCOUNTS_CACHE_PREFIX = 'linkedin_ads:accounts:';

    public function __construct(
        private readonly LinkedInAdsService $ads,
        private readonly IntegrationManager $manager,
    ) {}

    // ── Connection (the linkedin_ads integration) ───────────────────────────

    /** Connection status + the ad accounts it can operate on. */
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

    /** Pick the ad account this tab operates on. */
    public function selectAccount(Request $request): JsonResponse
    {
        $data = $request->validate(['ad_account_id' => ['required', 'string']]);
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect LinkedIn Ads first.');

        $account = $this->findAccount($data['ad_account_id']);
        abort_if($account === null, 422, 'That ad account is not available on the connected LinkedIn Ads login.');
        abort_if(! empty($account['disabled']), 422, 'That ad account belongs to a disabled connection. Re-enable it on the Integrations page first.');

        $settings = $conn->additional_settings ?? [];
        $settings['selected_ad_account_id'] = $data['ad_account_id'];
        $conn->update(['additional_settings' => $settings]);

        return response()->json(['selected_account' => $data['ad_account_id']]);
    }

    /** Disconnect the dedicated paid-ads (linkedin_ads) connection. */
    public function disconnect(): JsonResponse
    {
        $this->connection()?->delete();
        Cache::forget(self::ACCOUNTS_CACHE_PREFIX.$this->currentOrg()->id);

        return response()->json(['message' => 'LinkedIn Ads disconnected.']);
    }

    // ── Mirror of the ad account on LinkedIn ────────────────────────────────

    /**
     * Live campaigns on the ad account, straight from LinkedIn (includes campaigns
     * created inside Campaign Manager itself). ?ad_account_id= overrides the org's
     * selected account.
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

    /** Pause or launch a campaign that lives on LinkedIn (by its campaign id). */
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
        // two views can't disagree. Campaigns made inside Campaign Manager have no
        // local row — nothing to update, which is fine.
        AdCampaign::where('organization_id', $this->currentOrg()->id)
            ->where('provider', 'linkedin')
            ->where('remote_id', $campaignId)
            ->update(['status' => $data['status']]);

        return response()->json(['id' => $campaignId, 'status' => $data['status']]);
    }

    /** Performance metrics for a campaign on LinkedIn (empty when it never delivered). */
    public function insights(Request $request, string $campaignId): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            return response()->json($this->ads->insights($conn, $adAccountId, $campaignId));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    /** "Delete" a campaign — LinkedIn archives it (stops delivering, leaves the list). */
    public function destroy(Request $request, string $campaignId): JsonResponse
    {
        [$conn, $adAccountId] = $this->connectionAndAccount($request->query('ad_account_id'));

        try {
            $this->ads->setCampaignStatus($conn, $adAccountId, $campaignId, 'DELETED');
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }

        AdCampaign::where('organization_id', $this->currentOrg()->id)
            ->where('provider', 'linkedin')
            ->where('remote_id', $campaignId)
            ->get()
            ->each(fn (AdCampaign $campaign) => $campaign->delete());

        return response()->json(['message' => 'Campaign deleted.']);
    }

    // ── AI drafting ─────────────────────────────────────────────────────────

    /**
     * Draft a campaign spec with Claude from a natural-language brief. Returns the
     * spec for the user to review/edit — nothing is created on LinkedIn here.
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
            return response()->json($ai->draftLinkedInCampaign($data['prompt'], $context));
        } catch (\Throwable $e) {
            abort(422, $e->getMessage());
        }
    }

    // ── Create ──────────────────────────────────────────────────────────────

    /**
     * Create a campaign group + campaign, PAUSED, on LinkedIn.
     *
     * The pipeline AI drafts are created through — the same role
     * TikTokAdsManagerController@createCampaign plays for the TikTok tab. The
     * creative is attached afterwards in LinkedIn Campaign Manager (see class doc).
     */
    public function createCampaign(Request $request): JsonResponse
    {
        $org  = $this->currentOrg();
        $conn = $this->connection();
        abort_if($conn === null, 422, 'Connect LinkedIn Ads before creating a campaign.');

        $data = $request->validate([
            'name'          => ['required', 'string', 'max:160'],
            'objective'     => ['required', 'in:BRAND_AWARENESS,WEBSITE_VISIT,ENGAGEMENT,VIDEO_VIEW,LEAD_GENERATION,WEBSITE_CONVERSION,JOB_APPLICANT'],
            'ad_account_id' => ['nullable', 'string'],
            'daily_budget'  => ['required', 'numeric', 'min:10'], // LinkedIn's practical floor is ~$10/day
            // targeting: explicit geo URNs from the picker…
            'locations'       => ['nullable', 'array'],
            'locations.*.key' => ['required_with:locations', 'string'],
            'locations.*.name' => ['nullable', 'string'],
            // …or country names resolved server-side (what AI drafts send).
            'countries'   => ['nullable', 'array'],
            'countries.*' => ['string', 'max:60'],
        ]);

        $adAccountId = $data['ad_account_id'] ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        $account = $this->findAccount($adAccountId);
        abort_if($account === null, 422, 'That ad account is not available on the connected LinkedIn Ads login.');
        abort_if(! empty($account['disabled']), 422, 'This ad account belongs to a disabled connection. Re-enable it on the Integrations page to create campaigns on it.');

        // Prefer explicitly picked geo URNs; else resolve the country names.
        $locations = collect($data['locations'] ?? [])->pluck('key')->filter()->values()->all();
        if (empty($locations) && ! empty($data['countries'])) {
            $locations = $this->ads->countryGeoUrns($conn, $data['countries']);
        }
        abort_if(
            empty($locations),
            422,
            'LinkedIn requires at least one target location, and none of the requested ones could be resolved.',
        );

        $campaign = AdCampaign::create([
            'organization_id'       => $org->id,
            'integration_id'        => $conn->id,
            'ad_account_id'         => $adAccountId,
            'provider'              => 'linkedin',
            'name'                  => $data['name'],
            'objective'             => $data['objective'],
            'buying_type'           => 'AUCTION',
            'daily_budget'          => (int) round(((float) $data['daily_budget']) * 100),
            'special_ad_categories' => [],
            'status'                => 'PAUSED',
        ]);

        try {
            $this->ads->createCampaign($conn, $campaign, [
                'locations' => $locations,
                'currency'  => (string) ($account['currency'] ?? 'USD'),
            ]);
        } catch (\Throwable $e) {
            $campaign->update(['error' => $e->getMessage()]);

            return response()->json([
                'message'  => $e->getMessage(),
                'campaign' => $campaign->fresh(),
            ], 422);
        }

        return response()->json($campaign->fresh(), 201);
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
        abort_if($conn === null, 422, 'Connect LinkedIn Ads first.');

        return [$conn, $adAccountId];
    }

    /** The dedicated paid-ads connection for this org. */
    private function connection(): ?Integration
    {
        return Integration::where('organization_id', $this->currentOrg()->id)
            ->where('identifier', 'linkedin_ads')
            ->first();
    }

    /**
     * The ad accounts the connection can operate on. Cached briefly to avoid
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
            $provider = $this->manager->get('linkedin_ads');

            if ($conn === null || ! $provider instanceof LinkedInAdsIntegration) {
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
