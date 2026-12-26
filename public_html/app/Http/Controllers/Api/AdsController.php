<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Integrations\IntegrationManager;
use App\Integrations\Providers\MetaAdsIntegration;
use App\Models\Ad;
use App\Models\AdCampaign;
use App\Models\AdFormDraft;
use App\Models\AdSet;
use App\Models\Integration;
use App\Models\Organization;
use App\Services\MetaAdsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;

/**
 * Paid-ads (Meta Marketing API) endpoints.
 *
 * Campaigns are created PAUSED — nothing spends until the user launches them.
 * One create call orchestrates the full hierarchy: campaign → ad set → ad.
 */
class AdsController extends Controller
{
    public function __construct(
        private readonly MetaAdsService $ads,
        private readonly IntegrationManager $manager,
    ) {}

    // ── Connection (the meta_ads integration) ───────────────────────────────

    /** Connection status + ad accounts aggregated across all Meta connections. */
    public function status(Request $request): JsonResponse
    {
        $conns = $this->metaConnections();

        if ($conns->isEmpty()) {
            return response()->json(['connected' => false]);
        }

        return response()->json([
            'connected'        => true,
            'has_ads_connection' => $conns->contains(fn (Integration $i) => $i->identifier === 'meta_ads'),
            'connections'      => $conns->map(fn (Integration $i) => [
                'id' => $i->id, 'name' => $i->name, 'type' => $i->identifier,
            ])->values(),
            'ad_accounts'      => $this->aggregateAdAccounts($request->boolean('refresh')),
            'selected_account' => $this->selectedAccountId(),
        ]);
    }

    /** Pick the default ad account for new campaigns (from any connected Meta login). */
    public function selectAccount(Request $request): JsonResponse
    {
        $data    = $request->validate(['ad_account_id' => ['required', 'string']]);
        $primary = $this->primaryConnection();
        abort_if($primary === null, 422, 'Connect a Meta account first.');

        $account = $this->findAggregatedAccount($data['ad_account_id']);
        abort_if($account === null, 422, 'That ad account is not available on any connected Meta login.');
        abort_if(! empty($account['disabled']), 422, 'That ad account belongs to a disabled connection. Re-enable it on the Integrations page first.');

        $settings = $primary->additional_settings ?? [];
        $settings['selected_ad_account_id'] = $data['ad_account_id'];
        $primary->update(['additional_settings' => $settings]);

        return response()->json(['selected_account' => $data['ad_account_id']]);
    }

    /** The current user's last campaign inputs (per org), for pre-filling the form. */
    public function lastForm(Request $request): JsonResponse
    {
        $org   = $this->currentOrg();
        $draft = AdFormDraft::where('user_id', $request->user()->id)
            ->where('organization_id', $org->id)
            ->first();

        return response()->json($draft?->data ?? null);
    }

    /** Instagram accounts available to the given ad account — for the picker. */
    public function instagramAccounts(Request $request): JsonResponse
    {
        $adAccountId = $request->query('ad_account_id') ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        // Use the connection that actually owns this account (its token can read its IG accounts).
        $conn = $this->resolveConnectionForAccount($adAccountId) ?? $this->primaryConnection();
        abort_if($conn === null, 422, 'Connect a Meta account first.');

        return response()->json($this->ads->instagramAccounts($conn, $adAccountId));
    }

    /** Live geo-location search for the targeting picker (countries, regions, cities, markets). */
    public function geoSearch(Request $request): JsonResponse
    {
        $data = $request->validate(['q' => ['required', 'string', 'min:1', 'max:100']]);

        // Any live connection's token can run the search (it just needs ads read access).
        $conn = $this->metaConnections()->first(fn (Integration $i) => ! $i->disabled)
            ?? $this->primaryConnection();
        abort_if($conn === null, 422, 'Connect a Meta account first.');

        return response()->json($this->ads->searchGeoLocations($conn, $data['q']));
    }

    /** Disconnect the dedicated paid-ads (meta_ads) connection (other Meta logins stay on /integrations). */
    public function disconnect(): JsonResponse
    {
        $this->connection()?->delete();
        Cache::forget('ads:accounts:'.$this->currentOrg()->id);

        return response()->json(['message' => 'Meta Ads disconnected.']);
    }

    // ── Campaigns ────────────────────────────────────────────────────────────

    public function index(): JsonResponse
    {
        $org = $this->currentOrg();

        $campaigns = AdCampaign::where('organization_id', $org->id)
            // Scoped by provider: ad_campaigns is shared with the TikTok ads feature.
            ->where('provider', 'meta')
            ->with(['adSets.ads'])
            ->latest()
            ->get();

        return response()->json($campaigns);
    }

    /**
     * Create a full campaign (campaign → ad set → ad), PAUSED, on Meta.
     */
    public function store(Request $request): JsonResponse
    {
        $org = $this->currentOrg();
        abort_if($this->metaConnections()->isEmpty(), 422, 'Connect a Meta account before creating a campaign.');

        $data = $request->validate([
            'name'                => ['required', 'string', 'max:160'],
            'objective'           => ['required', 'in:OUTCOME_TRAFFIC,OUTCOME_ENGAGEMENT,OUTCOME_AWARENESS,OUTCOME_LEADS,OUTCOME_SALES,OUTCOME_APP_PROMOTION'],
            'buying_type'         => ['nullable', 'in:AUCTION,RESERVED'],
            'budget_strategy'     => ['nullable', 'in:campaign,adset'],
            'ad_account_id'       => ['nullable', 'string'],
            'daily_budget'        => ['required', 'numeric', 'min:1'],     // major currency units (e.g. dollars)
            'optimization_goal'   => ['nullable', 'string', 'max:50'],
            'billing_event'       => ['nullable', 'string', 'max:50'],
            'countries'           => ['nullable', 'array'],
            'countries.*'         => ['string', 'size:2'],
            'locations'           => ['nullable', 'array'],
            'locations.*.key'     => ['required_with:locations', 'string'],
            'locations.*.type'    => ['required_with:locations', 'in:country,country_group,region,city,geo_market,zip,electoral_district'],
            'locations.*.name'    => ['nullable', 'string'],
            'age_min'             => ['nullable', 'integer', 'min:13', 'max:65'],
            'age_max'             => ['nullable', 'integer', 'min:13', 'max:65'],
            'genders'             => ['nullable', 'array'],
            'genders.*'           => ['integer', 'in:1,2'],
            'publisher_platforms'   => ['nullable', 'array'],
            'publisher_platforms.*' => ['in:facebook,instagram,threads,audience_network,messenger'],
            'instagram_user_id'   => ['nullable', 'string'], // chosen IG account (also drives Threads)
            'start_time'          => ['nullable', 'date'],
            'end_time'            => ['nullable', 'date'],
            'frequency_cap'       => ['nullable', 'integer', 'min:1', 'max:10'], // Reservation only
            // creative
            'creative_type'       => ['required', 'in:post,link'],
            'object_story_id'     => ['required_if:creative_type,post', 'nullable', 'string'],
            'page_id'             => ['required_if:creative_type,link', 'nullable', 'string'],
            'link'                => ['required_if:creative_type,link', 'nullable', 'url'],
            'message'             => ['nullable', 'string'],
            'headline'            => ['nullable', 'string', 'max:255'],
            'image_url'           => ['nullable', 'url'],
        ]);

        $adAccountId = $data['ad_account_id'] ?? $this->selectedAccountId();
        abort_if($adAccountId === null, 422, 'No ad account selected.');

        // Use whichever connected Meta login owns this ad account (its token has ads
        // permission), and record it on the campaign. Reject unknown accounts, and reject
        // accounts that are only reachable via a DISABLED connection (with a clear reason).
        $account = $this->findAggregatedAccount($adAccountId);
        abort_if($account === null, 422, 'That ad account is not available on any connected Meta login.');
        abort_if(! empty($account['disabled']), 422, 'This ad account belongs to a disabled connection. Re-enable it on the Integrations page to create campaigns on it.');
        $conn = Integration::find($account['integration_id']);
        abort_if($conn === null, 422, 'That ad account is not available on any connected Meta login.');

        $buyingType  = $data['buying_type'] ?? 'AUCTION';
        $isReserved  = $buyingType === 'RESERVED';
        $budgetMinor = (int) round(((float) $data['daily_budget']) * 100); // → minor units

        if ($isReserved) {
            // Reservation (Reach & Frequency): only a subset of objectives, and a
            // fixed schedule + frequency cap are mandatory. The budget is a single
            // total for the reservation — not daily, and not on the campaign.
            if (! in_array($data['objective'], ['OUTCOME_AWARENESS', 'OUTCOME_ENGAGEMENT'], true)) {
                abort(422, 'Reservation supports only the Awareness and Engagement objectives.');
            }
            if (empty($data['start_time']) || empty($data['end_time']) || empty($data['frequency_cap'])) {
                abort(422, 'Reservation requires a start date, end date, and frequency cap.');
            }
            $campaignBudget = null;
            $adSetBudget    = null;
        } else {
            // Where the budget lives: on the campaign (CBO, default) or the ad set.
            $budgetStrategy = $data['budget_strategy'] ?? 'campaign';
            $campaignBudget = $budgetStrategy === 'campaign' ? $budgetMinor : null;
            $adSetBudget    = $budgetStrategy === 'adset'    ? $budgetMinor : null;
        }

        // Build the targeting spec from simple inputs.
        $targeting = [
            'geo_locations' => $this->geoLocationsFrom($data),
        ];
        if (isset($data['age_min'])) $targeting['age_min'] = $data['age_min'];
        if (isset($data['age_max'])) $targeting['age_max'] = $data['age_max'];
        if (! empty($data['genders'])) $targeting['genders'] = $data['genders'];

        $creative = $data['creative_type'] === 'post'
            ? ['object_story_id' => $data['object_story_id']]
            : array_filter([
                'page_id'           => $data['page_id'] ?? null,
                'link'              => $data['link'] ?? null,
                'message'           => $data['message'] ?? null,
                'headline'          => $data['headline'] ?? null,
                'image_url'         => $data['image_url'] ?? null,
                'instagram_user_id' => $data['instagram_user_id'] ?? null, // chosen IG identity
            ]);

        // Persist the local hierarchy first (DRAFT-ish, PAUSED).
        $campaign = AdCampaign::create([
            'organization_id'       => $org->id,
            'integration_id'        => $conn->id,
            'ad_account_id'         => $adAccountId,
            'provider'              => 'meta',
            'name'                  => $data['name'],
            'objective'             => $data['objective'],
            'buying_type'           => $buyingType,
            // Campaign-budget strategy puts the budget here (shown on the campaign
            // row in Ads Manager); ad-set strategy leaves these null.
            'daily_budget'          => $campaignBudget,
            'bid_strategy'          => $campaignBudget !== null ? 'LOWEST_COST_WITHOUT_CAP' : null,
            'special_ad_categories' => [],
            'status'                => 'PAUSED',
        ]);

        $set = AdSet::create([
            'ad_campaign_id'      => $campaign->id,
            'organization_id'     => $org->id,
            'name'                => $data['name'].' — Ad set',
            'daily_budget'        => $adSetBudget,
            'frequency_cap'       => $isReserved ? (int) $data['frequency_cap'] : null,
            'billing_event'       => $data['billing_event'] ?? 'IMPRESSIONS',
            'optimization_goal'   => $this->optimizationGoalFor($data['objective'], $data['optimization_goal'] ?? null, $isReserved),
            'publisher_platforms' => $data['publisher_platforms'] ?? null,
            'targeting'           => $targeting,
            'start_time'          => isset($data['start_time']) ? Carbon::parse($data['start_time']) : null,
            'end_time'            => isset($data['end_time']) ? Carbon::parse($data['end_time']) : null,
            'status'              => 'PAUSED',
        ]);

        $ad = Ad::create([
            'ad_set_id'       => $set->id,
            'organization_id' => $org->id,
            'name'            => $data['name'].' — Ad',
            'creative'        => $creative,
            // Reservation campaigns require at least one ACTIVE ad (Meta error 2626
            // otherwise). The campaign + ad set stay PAUSED, so nothing delivers until
            // the user launches — an active ad inside a paused campaign does not spend.
            'status'          => $isReserved ? 'ACTIVE' : 'PAUSED',
        ]);

        // Push to Meta, recording any failure on the object that failed.
        try {
            // For Reservation, secure Meta's verdict on the reservation BEFORE creating
            // the campaign on Meta. The prediction is an account-level object, so we can
            // build and validate it first; if Meta refuses, we throw here and no empty
            // campaign shell is ever created on Meta.
            if ($isReserved) {
                // Reserve inventory: build a reach-frequency prediction, then the
                // ad set references it (creating the ad set performs the reservation).
                $pageId = $data['creative_type'] === 'link'
                    ? ($data['page_id'] ?? null)
                    : (str_contains((string) ($data['object_story_id'] ?? ''), '_')
                        ? explode('_', $data['object_story_id'])[0] : null);
                abort_if($pageId === null, 422, 'Reservation needs a Page as the destination (a page_id or a page post).');

                $placements = $data['publisher_platforms'] ?? ['facebook'];

                $rfTarget = $targeting;
                $rfTarget['publisher_platforms'] = $placements;
                if (in_array('facebook', $placements, true)) {
                    $rfTarget['facebook_positions'] = ['feed'];
                }
                if (array_intersect(['instagram', 'threads'], $placements)) {
                    $rfTarget['instagram_positions'] = ['stream'];
                }
                $rfTarget['device_platforms'] = ['mobile', 'desktop'];

                // destination_ids must include the Instagram account when Instagram
                // or Threads placements are used, or Meta rejects the prediction.
                $destinationIds = [$pageId];
                if (array_intersect(['instagram', 'threads'], $placements)) {
                    // Use the chosen Instagram account, else auto-detect the first.
                    $igId = $data['instagram_user_id'] ?? $this->ads->instagramUserId($conn, $adAccountId);
                    if ($igId) {
                        $destinationIds[] = $igId;
                    }
                }

                // The form supplies a DATE only, which parses to 00:00 (midnight).
                // Meta's Reach & Frequency system refuses a midnight start (it returns an
                // unevaluable prediction: status 12, reach 0, no minimums), so anchor the
                // window to midday and keep the start safely ahead of now.
                $rfStart = Carbon::parse($data['start_time'])->setTime(12, 0);
                if ($rfStart->lt(now()->addHour())) {
                    $rfStart = now()->addHours(3);
                }
                $rfStop = Carbon::parse($data['end_time'])->setTime(12, 0);
                if ($rfStop->lte($rfStart)) {
                    $rfStop = $rfStart->copy()->addDays(7);
                }

                $predictionId = $this->ads->createReachFrequencyPrediction($conn, $adAccountId, [
                    'objective'         => $data['objective'],
                    'optimization_goal' => $this->optimizationGoalFor($data['objective'], $data['optimization_goal'] ?? null, true),
                    'start_time'        => $rfStart->timestamp,
                    'stop_time'         => $rfStop->timestamp,
                    'frequency_cap'     => (int) $data['frequency_cap'],
                    'target_spec'       => $rfTarget,
                    'budget'            => $budgetMinor,
                    'destination_ids'   => $destinationIds,
                ]);

                // Wait for Meta's verdict before booking. The prediction is computed
                // asynchronously and can only be reserved once it succeeds; this throws
                // a clear reason if Meta refuses (audience/budget/dates/eligibility).
                $this->ads->assertReservablePrediction($conn, $predictionId);

                // A successful prediction is only a *quote* — reserve it (action=reserve)
                // to actually hold the inventory. The reserved prediction id is what the
                // ad set must attach, or Meta rejects it with 2625 ("quote not reserved").
                $reservedId = $this->ads->reservePrediction($conn, $adAccountId, $predictionId);

                $set->update(['rf_prediction_id' => $reservedId]);
            }

            // Reservation accepted (or an auction campaign) — only now create the
            // campaign on Meta, so a refused reservation never leaves an empty shell.
            $this->ads->createCampaign($conn, $campaign);

            $set->setRelation('campaign', $campaign->fresh());
            $this->ads->createAdSet($conn, $set);
            $ad->setRelation('adSet', $set->fresh()->setRelation('campaign', $campaign->fresh()));
            $this->ads->createAd($conn, $ad);

            if ($isReserved) {
                // A reservation is a temporary hold — Meta releases it (and archives the
                // campaign) within minutes unless it is published. So publish immediately:
                // activate the ad set + campaign (the ad is already ACTIVE). The campaign
                // becomes Scheduled; it does NOT spend until the reserved start date.
                $this->ads->setStatus($conn, $set->remote_id, 'ACTIVE');
                $this->ads->setStatus($conn, $campaign->remote_id, 'ACTIVE');
                $set->update(['status' => 'ACTIVE']);
                $campaign->update(['status' => 'ACTIVE']);
            }
        } catch (\Throwable $e) {
            // Mark the campaign with the error; leave the local rows for inspection.
            $campaign->update(['error' => $e->getMessage()]);

            return response()->json([
                'message'  => $e->getMessage(),
                'campaign' => $campaign->fresh(['adSets.ads']),
            ], 422);
        }

        // Remember THIS user's inputs (per org) so their next campaign is pre-filled.
        AdFormDraft::updateOrCreate(
            ['user_id' => $request->user()->id, 'organization_id' => $org->id],
            ['data' => $data],
        );

        return response()->json($campaign->fresh(['adSets.ads']), 201);
    }

    public function show(string $id): JsonResponse
    {
        $campaign = $this->findCampaign($id);

        return response()->json($campaign->load('adSets.ads'));
    }

    /** Activate everything in the campaign (campaign + ad sets + ads → ACTIVE). */
    public function launch(string $id): JsonResponse
    {
        return $this->switchStatus($id, 'ACTIVE');
    }

    /** Pause the whole campaign. */
    public function pause(string $id): JsonResponse
    {
        return $this->switchStatus($id, 'PAUSED');
    }

    /** Performance metrics for the campaign (impressions, reach, spend, clicks…). */
    public function insights(string $id): JsonResponse
    {
        $campaign = $this->findCampaign($id);
        $conn     = $campaign->integration ?? $this->connection();
        abort_if($conn === null || ! $campaign->remote_id, 422, 'Campaign is not live on Meta yet.');

        return response()->json($this->ads->insights($conn, $campaign->remote_id));
    }

    public function destroy(string $id): JsonResponse
    {
        $campaign = $this->findCampaign($id);

        // Best-effort delete on Meta (set DELETED), then soft-delete locally.
        $conn = $campaign->integration ?? $this->connection();
        if ($conn && $campaign->remote_id) {
            try {
                $this->ads->setStatus($conn, $campaign->remote_id, 'DELETED');
            } catch (\Throwable) {
                // ignore — local cleanup still proceeds
            }
        }

        $campaign->adSets()->each(function (AdSet $s) {
            $s->ads()->delete();
            $s->delete();
        });
        $campaign->delete();

        return response()->json(['message' => 'Campaign deleted.']);
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private function switchStatus(string $id, string $status): JsonResponse
    {
        $campaign = $this->findCampaign($id);
        $conn     = $campaign->integration ?? $this->connection();
        abort_if($conn === null || ! $campaign->remote_id, 422, 'Campaign is not live on Meta yet.');

        // Never let an incomplete campaign be launched: with no ad set on Meta there is
        // nothing to deliver, so activating it would only create a hollow "ACTIVE" shell
        // (e.g. a reservation that was refused after the campaign object was created).
        if ($status === 'ACTIVE') {
            abort_unless(
                $campaign->adSets()->whereNotNull('remote_id')->exists(),
                422,
                'This campaign has no ad set on Meta, so there is nothing to launch — it was never completed (the reservation may have been refused). Delete it and create it again.',
            );
        }

        try {
            if (($campaign->buying_type ?: 'AUCTION') === 'RESERVED') {
                // Reach & Frequency: Meta locks the ad set + campaign to the reservation
                // and rejects toggling them ("Campaign status invalid in ads"). The AD is
                // the unit that actually pauses/resumes delivery (the On/Off toggle in Ads
                // Manager's Ads tab). Toggle the ad(s); mirror the state on the campaign row.
                foreach ($campaign->adSets()->with('ads')->get() as $set) {
                    foreach ($set->ads as $ad) {
                        if ($ad->remote_id) {
                            $this->ads->setStatus($conn, $ad->remote_id, $status);
                            $ad->update(['status' => $status]);
                        }
                    }
                }
                $campaign->update(['status' => $status, 'error' => null]);
            } else {
                // Auction: toggle the whole hierarchy. Order matters going ACTIVE:
                // ad → ad set → campaign all need to be active to deliver.
                foreach ($campaign->adSets()->with('ads')->get() as $set) {
                    foreach ($set->ads as $ad) {
                        if ($ad->remote_id) {
                            $this->ads->setStatus($conn, $ad->remote_id, $status);
                            $ad->update(['status' => $status]);
                        }
                    }
                    if ($set->remote_id) {
                        $this->ads->setStatus($conn, $set->remote_id, $status);
                        $set->update(['status' => $status]);
                    }
                }
                $this->ads->setStatus($conn, $campaign->remote_id, $status);
                $campaign->update(['status' => $status, 'error' => null]);
            }
        } catch (\Throwable $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        return response()->json($campaign->fresh(['adSets.ads']));
    }

    /**
     * Pick an optimization goal compatible with the campaign objective. Meta
     * rejects mismatches (e.g. LINK_CLICKS with an Awareness objective), so we
     * fall back to a safe valid goal when the requested one isn't allowed.
     */
    private function optimizationGoalFor(string $objective, ?string $requested, bool $reserved = false): string
    {
        // Auction: full performance-goal set per objective.
        $auction = [
            'OUTCOME_AWARENESS'     => ['REACH', 'IMPRESSIONS', 'AD_RECALL_LIFT', 'THRUPLAY', 'TWO_SECOND_CONTINUOUS_VIDEO_VIEWS'],
            'OUTCOME_TRAFFIC'       => ['LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS', 'CONVERSATIONS', 'QUALITY_CALL'],
            'OUTCOME_ENGAGEMENT'    => ['CONVERSATIONS', 'POST_ENGAGEMENT', 'THRUPLAY', 'TWO_SECOND_CONTINUOUS_VIDEO_VIEWS', 'PAGE_LIKES', 'EVENT_RESPONSES', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS', 'OFFSITE_CONVERSIONS', 'QUALITY_CALL'],
            'OUTCOME_LEADS'         => ['OFFSITE_CONVERSIONS', 'LEAD_GENERATION', 'QUALITY_LEAD', 'CONVERSATIONS', 'QUALITY_CALL', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS', 'SUBSCRIBERS'],
            'OUTCOME_SALES'         => ['OFFSITE_CONVERSIONS', 'VALUE', 'CONVERSATIONS', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS', 'REACH', 'IMPRESSIONS'],
            'OUTCOME_APP_PROMOTION' => ['APP_INSTALLS', 'APP_INSTALLS_AND_OFFSITE_CONVERSIONS', 'OFFSITE_CONVERSIONS', 'VALUE', 'LINK_CLICKS', 'REACH', 'IMPRESSIONS'],
        ];
        // Reservation (Reach & Frequency): only Awareness & Engagement, narrower goals.
        $reservation = [
            'OUTCOME_AWARENESS'  => ['REACH', 'IMPRESSIONS', 'AD_RECALL_LIFT', 'THRUPLAY'],
            'OUTCOME_ENGAGEMENT' => ['THRUPLAY', 'TWO_SECOND_CONTINUOUS_VIDEO_VIEWS', 'POST_ENGAGEMENT', 'REACH', 'IMPRESSIONS'],
        ];

        $map  = $reserved ? $reservation : $auction;
        $list = $map[$objective] ?? ['REACH'];

        return ($requested && in_array($requested, $list, true)) ? $requested : $list[0];
    }

    private function connection(): ?Integration
    {
        return Integration::where('organization_id', $this->currentOrg()->id)
            ->where('identifier', 'meta_ads')
            ->first();
    }

    /** Meta-family connections that can own ad accounts, in ads-capability preference order. */
    private const META_IDENTIFIERS = ['meta_ads', 'facebook', 'instagram', 'threads'];

    /** All Meta connections for the org that have a token, ordered by ads preference (meta_ads first). */
    private function metaConnections(): Collection
    {
        $order = array_flip(self::META_IDENTIFIERS);

        return Integration::where('organization_id', $this->currentOrg()->id)
            ->whereIn('identifier', self::META_IDENTIFIERS)
            ->get()
            // Include disabled connections too — their accounts are still SHOWN (marked
            // disabled, not usable for new campaigns); only soft-deleted / disconnected
            // ones are dropped (excluded by the default query scope). Live connections
            // sort first so a shared account is owned by a usable connection.
            ->filter(fn (Integration $i) => (bool) $i->access_token)
            ->sortBy(fn (Integration $i) => ($i->disabled ? 100 : 0) + ($order[$i->identifier] ?? 99))
            ->values();
    }

    /**
     * Ad accounts aggregated across every Meta connection, deduped by id. Each account
     * is tagged with the connection that should operate on it (the first one, in ads
     * preference order, that can see it). Cached briefly to avoid refetching per request.
     *
     * @return array<int,array<string,mixed>>
     */
    private function aggregateAdAccounts(bool $fresh = false): array
    {
        $key = 'ads:accounts:'.$this->currentOrg()->id;
        if ($fresh) {
            Cache::forget($key);
        }

        return Cache::remember($key, 300, function () {
            $provider = $this->manager->get('meta_ads');
            if (! $provider instanceof MetaAdsIntegration) {
                return [];
            }

            $merged = [];
            foreach ($this->metaConnections() as $conn) {
                try {
                    $accts = $provider->fetchAdAccounts($conn->access_token);
                } catch (\Throwable) {
                    continue; // a connection without ads permission contributes nothing
                }
                foreach ($accts as $a) {
                    $id = (string) ($a['id'] ?? '');
                    if ($id === '' || isset($merged[$id])) {
                        continue; // first connection (preference order) owns the account
                    }
                    $merged[$id] = $a + [
                        'integration_id'  => $conn->id,
                        'connection_name' => $conn->name,
                        'connection_type' => $conn->identifier,
                        // Owner is the first (live-first) connection that sees it, so this is
                        // true only when the account is reachable ONLY via a disabled login.
                        'disabled'        => (bool) $conn->disabled,
                    ];
                }
            }

            return array_values($merged);
        });
    }

    /** The matching aggregated ad account (incl. its `disabled` flag), or null. */
    private function findAggregatedAccount(string $adAccountId): ?array
    {
        $bare = ltrim($adAccountId, 'act_');

        return collect($this->aggregateAdAccounts())->first(
            fn (array $a) => (string) ($a['id'] ?? '') === $adAccountId
                || (string) ($a['account_id'] ?? '') === $bare,
        );
    }

    /** The Integration whose token should operate on a given ad account (null if disabled/unknown). */
    private function resolveConnectionForAccount(string $adAccountId): ?Integration
    {
        $match = $this->findAggregatedAccount($adAccountId);

        if (! $match || ! empty($match['disabled'])) {
            return null; // unknown, or only reachable via a disabled connection
        }

        return Integration::find($match['integration_id']);
    }

    /** The connection that stores the per-org default selected account (first Meta connection). */
    private function primaryConnection(): ?Integration
    {
        return $this->metaConnections()->first();
    }

    /** The org's default selected ad account (stored on the primary Meta connection). */
    private function selectedAccountId(): ?string
    {
        return ($this->primaryConnection()?->additional_settings ?? [])['selected_ad_account_id'] ?? null;
    }

    /**
     * Build the Meta targeting `geo_locations` spec from the picker's selected locations
     * (each {key,type}), grouped by type. Falls back to the legacy countries list, then US.
     *
     * @param  array<string,mixed>  $data
     * @return array<string,mixed>
     */
    private function geoLocationsFrom(array $data): array
    {
        // location type => [geo_locations field, is it a {key:…} object list vs a plain code list]
        $map = [
            'country'            => ['countries', false],
            'country_group'      => ['country_groups', false],
            'region'             => ['regions', true],
            'city'               => ['cities', true],
            'geo_market'         => ['geo_markets', true],
            'zip'                => ['zips', true],
            'electoral_district' => ['electoral_districts', true],
        ];

        $geo = [];
        foreach ($data['locations'] ?? [] as $loc) {
            $key  = (string) ($loc['key'] ?? '');
            $type = (string) ($loc['type'] ?? '');
            if ($key === '' || ! isset($map[$type])) {
                continue;
            }
            [$field, $keyed] = $map[$type];
            $geo[$field][] = $keyed ? ['key' => $key] : $key;
        }

        if (! empty($geo)) {
            return $geo;
        }

        return ['countries' => $data['countries'] ?? ['US']];
    }

    private function findCampaign(string $id): AdCampaign
    {
        return AdCampaign::where('organization_id', $this->currentOrg()->id)
            // Scoped by provider so a TikTok campaign can never be driven through the
            // Meta endpoints (its remote ids only mean something on TikTok).
            ->where('provider', 'meta')
            ->findOrFail($id);
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');

        return $org;
    }
}
