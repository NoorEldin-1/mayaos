<?php

namespace App\Services;

use App\Models\Ad;
use App\Models\AdCampaign;
use App\Models\AdSet;
use App\Models\Integration;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Thin wrapper over the Meta Marketing API (Graph API) for creating and managing
 * paid ad objects: campaign → ad set → creative → ad, plus status + insights.
 *
 * All objects are created PAUSED by default — nothing spends money until the user
 * explicitly activates the campaign. Budgets are in the ad account's minor currency
 * unit (e.g. cents), exactly as the Marketing API expects.
 */
class MetaAdsService
{
    // ── Campaign ──────────────────────────────────────────────────────────────

    /** Create the campaign object on Meta and store its remote id. */
    public function createCampaign(Integration $integration, AdCampaign $campaign): AdCampaign
    {
        $params = [
            'name'                  => $campaign->name,
            'objective'             => $campaign->objective,
            'buying_type'           => $campaign->buying_type ?: 'AUCTION',
            'status'                => $campaign->status ?: 'PAUSED',
            'special_ad_categories' => json_encode($campaign->special_ad_categories ?? []),
            'access_token'          => $this->token($integration),
        ];

        if (($campaign->buying_type ?: 'AUCTION') === 'RESERVED') {
            // Reservation (Reach & Frequency): no campaign budget and no budget-
            // sharing flag — the budget comes from the reservation on the ad set.
        } elseif ($campaign->daily_budget || $campaign->lifetime_budget) {
            // Campaign Budget Optimization: budget on the campaign (shown on the
            // campaign row in Ads Manager). A bid strategy is required with it.
            if ($campaign->daily_budget)    $params['daily_budget']    = $campaign->daily_budget;
            if ($campaign->lifetime_budget) $params['lifetime_budget'] = $campaign->lifetime_budget;
            $params['bid_strategy'] = $campaign->bid_strategy ?: 'LOWEST_COST_WITHOUT_CAP';
        } else {
            // Ad-set budget strategy: budget lives on each ad set, so Meta requires
            // this flag to be set explicitly. false = no cross-ad-set sharing.
            $params['is_adset_budget_sharing_enabled'] = 'false';
        }

        $resp = $this->post($this->acctUrl($campaign->ad_account_id, '/campaigns'), $params);

        $campaign->update(['remote_id' => $resp['id'] ?? null, 'error' => null]);

        return $campaign->fresh();
    }

    // ── Reach & Frequency (Reservation) ───────────────────────────────────────

    /**
     * Create a Reach & Frequency prediction for a RESERVED campaign and return its
     * id. The id is used as `rf_prediction_id` on the ad set, and creating that ad
     * set reserves the inventory. prediction_mode=1 → predict reach for the budget.
     *
     * @param array{objective:string,optimization_goal:string,start_time:int,stop_time:int,frequency_cap:int,target_spec:array<string,mixed>,budget:int,destination_ids:array<int,string>} $p
     */
    public function createReachFrequencyPrediction(Integration $integration, string $adAccountId, array $p): string
    {
        $resp = $this->post($this->acctUrl($adAccountId, '/reachfrequencypredictions'), [
            'objective'         => $p['objective'],
            'optimization_goal' => $p['optimization_goal'],
            'start_time'        => $p['start_time'],
            'stop_time'         => $p['stop_time'],
            'frequency_cap'     => $p['frequency_cap'],
            'target_spec'       => json_encode($p['target_spec']),
            'prediction_mode'   => 1,
            'budget'            => $p['budget'],
            'destination_ids'   => json_encode($p['destination_ids']),
            'access_token'      => $this->token($integration),
        ]);

        $id = $resp['id'] ?? null;
        if (! $id) {
            throw new \RuntimeException('Reach & Frequency prediction did not return an id.');
        }

        return (string) $id;
    }

    /**
     * Wait for Meta's verdict on a Reach & Frequency prediction, then return its
     * final state. The prediction is computed asynchronously: the create call
     * returns an id immediately, but it can only be attached to an ad set once it
     * finishes (prediction_progress → 100) and lands on a SUCCESS status. Attaching
     * a still-pending or failed prediction is what triggers Meta error 2625.
     *
     * status: 2 = PENDING (computing), 1 = SUCCESS (reservable), 15 = FAIL (not
     *         enough inventory to guarantee the reservation). Any non-1 settled
     *         status means it can't be booked.
     *
     * Throws a friendly RuntimeException when the prediction can't be reserved
     * (failed, or still pending after the polling window).
     *
     * @return array{status:int,progress:int,reach:?int,impressions:?int,budget:?int,minReach:?int,minBudget:?int}
     */
    public function assertReservablePrediction(Integration $integration, string $predictionId, int $tries = 8, int $sleepMs = 1500): array
    {
        $status = 2;
        $progress = 0;
        $reach = null;
        $impressions = null;
        $budget = null;
        $minReach = null;
        $minBudget = null;

        for ($i = 0; $i < $tries; $i++) {
            $resp = Http::get($this->graphUrl('/'.$predictionId), [
                'fields'       => 'status,prediction_progress,external_reach,external_impression,external_budget,external_minimum_reach,external_minimum_budget',
                'access_token' => $this->token($integration),
            ]);
            if ($resp->failed()) {
                $this->throwFriendly($resp);
            }

            $data = $resp->json() ?? [];
            $status      = (int) ($data['status'] ?? 2);
            $progress    = (int) ($data['prediction_progress'] ?? 0);
            $reach       = isset($data['external_reach']) ? (int) $data['external_reach'] : $reach;
            $impressions = isset($data['external_impression']) ? (int) $data['external_impression'] : $impressions;
            $budget      = isset($data['external_budget']) ? (int) $data['external_budget'] : $budget;
            $minReach    = isset($data['external_minimum_reach']) ? (int) $data['external_minimum_reach'] : $minReach;
            $minBudget   = isset($data['external_minimum_budget']) ? (int) $data['external_minimum_budget'] : $minBudget;

            // Settled — Meta has reached a verdict (success or failure).
            if ($status !== 2) {
                break;
            }

            // Still computing — wait before polling again (skip the wait on the last try).
            if ($i < $tries - 1) {
                usleep($sleepMs * 1000);
            }
        }

        if ($status === 1) {
            return compact('status', 'progress', 'reach', 'impressions', 'budget', 'minReach', 'minBudget');
        }

        if ($status === 2) {
            throw new \RuntimeException('Meta is still calculating this Reach & Frequency reservation. Please try creating the campaign again in a few moments.');
        }

        // Settled on a non-success status (e.g. 6/12/15) — Meta refused to guarantee the
        // reservation. Surface the concrete minimum budget/reach Meta requires when it
        // provides them, so the user knows exactly what to change.
        $reason = 'Meta refused this Reach & Frequency reservation.';
        if ($minBudget && $minReach) {
            $reason .= ' For this audience and schedule, Meta needs a minimum budget of about '
                .$this->money($minBudget).' to guarantee its minimum reach of '.number_format($minReach)
                .' people. Raise the budget above that — or widen the audience / lengthen the schedule — then try again.';
        } elseif ($minBudget) {
            $reason .= ' Meta needs a minimum budget of about '.$this->money($minBudget)
                .' for this reservation. Raise the budget and try again.';
        } else {
            // No minimums returned → Meta could not evaluate the request. This is often
            // transient (the prediction service is busy / rate-limited), or structural
            // (audience too small, dates too soon). Cover both without misleading blame.
            $reason .= ' Meta could not evaluate this reservation right now — this can happen if'
                .' the audience is too small or the start date is too soon, or if the prediction'
                .' service is temporarily busy. Try again in a few minutes, and if it persists'
                .' widen the audience or push the start date later.';
        }

        throw new \RuntimeException($reason);
    }

    /** Format a minor-unit (cents) amount as a rounded-up dollar string, e.g. 48893 → "$489". */
    private function money(int $minor): string
    {
        return '$'.number_format((int) ceil($minor / 100));
    }

    /**
     * Reserve a successful Reach & Frequency prediction and return the *reserved*
     * prediction id. A prediction that reaches SUCCESS status is only a quote
     * (reservation_status 0); it must be reserved with the `reserve` action before
     * an ad set can attach it, or Meta rejects the ad set with error 2625
     * ("Prediction Quote Not Reserved"). The returned id (reservation_status 1) is
     * what the ad set must use. Reserved inventory is held ~1 hour, so the ad set +
     * ad must be created promptly after this call.
     */
    public function reservePrediction(Integration $integration, string $adAccountId, string $predictionId): string
    {
        $resp = $this->post($this->acctUrl($adAccountId, '/reachfrequencypredictions'), [
            'action'           => 'reserve',
            'rf_prediction_id' => $predictionId,
            'access_token'     => $this->token($integration),
        ]);

        $id = $resp['id'] ?? null;
        if (! $id) {
            throw new \RuntimeException('Meta did not return a reserved prediction id.');
        }

        return (string) $id;
    }

    // ── Ad set ────────────────────────────────────────────────────────────────

    /** Create the ad set (budget, schedule, optimization, targeting + placements). */
    public function createAdSet(Integration $integration, AdSet $set): AdSet
    {
        $campaign = $set->campaign;

        // Reach & Frequency ad set: references the reservation prediction; budget,
        // targeting and optimization all come from the prediction itself.
        if ($set->rf_prediction_id) {
            $resp = $this->post($this->acctUrl($campaign->ad_account_id, '/adsets'), [
                'name'             => $set->name,
                'campaign_id'      => $campaign->remote_id,
                'rf_prediction_id' => $set->rf_prediction_id,
                'status'           => $set->status ?: 'PAUSED',
                'access_token'     => $this->token($integration),
            ]);

            $set->update(['remote_id' => $resp['id'] ?? null, 'error' => null]);

            return $set->fresh();
        }

        $targeting = $set->targeting ?? [];
        // Placements live inside the targeting spec.
        if (! empty($set->publisher_platforms)) {
            $targeting['publisher_platforms'] = $set->publisher_platforms;
        }
        // Meta requires at least a geo target; default to the account's country if none.
        if (empty($targeting['geo_locations'])) {
            $targeting['geo_locations'] = ['countries' => ['US']];
        }
        // Meta now requires an explicit Advantage+ audience decision in the targeting
        // spec. 0 = use the manual targeting we specified (no automatic expansion).
        if (! isset($targeting['targeting_automation'])) {
            $targeting['targeting_automation'] = ['advantage_audience' => 0];
        }

        $params = [
            'name'              => $set->name,
            'campaign_id'       => $campaign->remote_id,
            'billing_event'     => $set->billing_event,
            'optimization_goal' => $set->optimization_goal,
            'targeting'         => json_encode($targeting),
            'status'            => $set->status ?: 'PAUSED',
            'access_token'      => $this->token($integration),
        ];

        // Ad-set budget strategy: when the ad set carries the budget it also needs
        // a bid strategy. (Under campaign budget these stay null on the ad set.)
        if ($set->daily_budget || $set->lifetime_budget) {
            if ($set->daily_budget)    $params['daily_budget']    = $set->daily_budget;
            if ($set->lifetime_budget) $params['lifetime_budget'] = $set->lifetime_budget;
            $params['bid_strategy'] = $set->bid_strategy ?: 'LOWEST_COST_WITHOUT_CAP';
        }
        if ($set->start_time)      $params['start_time']      = $set->start_time->toIso8601String();
        if ($set->end_time)        $params['end_time']        = $set->end_time->toIso8601String();

        $resp = $this->post($this->acctUrl($campaign->ad_account_id, '/adsets'), $params);

        $set->update(['remote_id' => $resp['id'] ?? null, 'error' => null]);

        return $set->fresh();
    }

    // ── Creative + Ad ─────────────────────────────────────────────────────────

    /**
     * Create an ad creative, then the ad that uses it.
     *
     * The creative is built from `$ad->creative`, which supports either:
     *   - ['object_story_id' => '<pageid>_<postid>']  (promote an existing Page post)
     *   - ['page_id','link','message','image_url','name'] (a fresh link creative)
     */
    public function createAd(Integration $integration, Ad $ad): Ad
    {
        $set        = $ad->adSet;
        $campaign   = $set->campaign;
        $adAccount  = $campaign->ad_account_id;
        $token      = $this->token($integration);
        $spec       = $ad->creative ?? [];

        // 1) Create the creative
        $creativeParams = ['name' => $ad->name.' creative', 'access_token' => $token];

        if (! empty($spec['object_story_id'])) {
            $creativeParams['object_story_id'] = $spec['object_story_id'];
        } else {
            $storySpec = [
                'page_id'   => $spec['page_id'] ?? null,
                'link_data' => array_filter([
                    'link'    => $spec['link'] ?? null,
                    'message' => $spec['message'] ?? null,
                    'name'    => $spec['headline'] ?? null,
                    'picture' => $spec['image_url'] ?? null,
                ]),
            ];

            // Attach the Instagram account so Instagram and Threads placements can
            // deliver. Prefer the explicitly chosen account; otherwise auto-detect
            // the ad account's Instagram account. Without one, those placements are
            // dropped (Facebook-only).
            $igUserId = $spec['instagram_user_id'] ?? $this->instagramUserId($integration, $adAccount);
            if ($igUserId) {
                $storySpec['instagram_user_id'] = $igUserId;
            }

            $creativeParams['object_story_spec'] = json_encode($storySpec);
        }

        $creative = $this->post($this->acctUrl($adAccount, '/adcreatives'), $creativeParams);
        $creativeId = $creative['id'] ?? null;

        // 2) Create the ad referencing the creative
        $resp = $this->post($this->acctUrl($adAccount, '/ads'), [
            'name'         => $ad->name,
            'adset_id'     => $set->remote_id,
            'creative'     => json_encode(['creative_id' => $creativeId]),
            'status'       => $ad->status ?: 'PAUSED',
            'access_token' => $token,
        ]);

        $ad->update([
            'remote_creative_id' => $creativeId,
            'remote_id'          => $resp['id'] ?? null,
            'error'              => null,
        ]);

        return $ad->fresh();
    }

    // ── Targeting search ──────────────────────────────────────────────────────

    /**
     * Search Meta's ad geo-locations (countries, regions, cities, markets…) for the
     * targeting picker — mirrors the location search in Ads Manager. Returns each
     * match with the `key`/`type` the targeting spec needs, plus a display label.
     *
     * @param  array<int,string>  $types
     * @return array<int,array{key:string,type:string,name:string,label:string,country_code:?string}>
     */
    public function searchGeoLocations(Integration $integration, string $query, array $types = ['country', 'country_group', 'region', 'city', 'geo_market']): array
    {
        $resp = Http::get($this->graphUrl('/search'), [
            'type'           => 'adgeolocation',
            'q'              => $query,
            'location_types' => json_encode(array_values($types)),
            'limit'          => 15,
            'access_token'   => $this->token($integration),
        ]);
        if ($resp->failed()) {
            $this->throwFriendly($resp);
        }

        return collect($resp->json('data') ?? [])
            ->map(function (array $d) {
                $name    = (string) ($d['name'] ?? '');
                $context = array_values(array_filter([
                    $d['region'] ?? null,
                    $d['country_name'] ?? null,
                ], fn ($p) => $p && $p !== $name));

                return [
                    'key'          => (string) ($d['key'] ?? ''),
                    'type'         => (string) ($d['type'] ?? ''),
                    'name'         => $name,
                    'label'        => $name.($context ? ' · '.implode(', ', $context) : ''),
                    'country_code' => $d['country_code'] ?? null,
                ];
            })
            ->filter(fn (array $r) => $r['key'] !== '' && $r['type'] !== '' && $r['name'] !== '')
            ->values()
            ->all();
    }

    // ── Status + insights ─────────────────────────────────────────────────────

    /** Flip a campaign/ad set/ad between ACTIVE and PAUSED on the platform. */
    public function setStatus(Integration $integration, string $remoteId, string $status): void
    {
        $this->post($this->graphUrl('/'.$remoteId), [
            'status'       => $status,
            'access_token' => $this->token($integration),
        ]);
    }

    /** Read performance metrics for any ad object (campaign/ad set/ad). */
    public function insights(Integration $integration, string $remoteId): array
    {
        $resp = Http::get($this->graphUrl('/'.$remoteId.'/insights'), [
            'fields'       => 'impressions,reach,clicks,spend,cpc,ctr,cpm',
            'access_token' => $this->token($integration),
        ]);

        if ($resp->failed()) {
            return [];
        }

        return $resp->json('data.0') ?? [];
    }

    // ── helpers ───────────────────────────────────────────────────────────────

    /**
     * Resolve a real Instagram account id to attach to ad creatives so Instagram
     * and Threads placements run under that IG identity.
     *
     * Read from the AD ACCOUNT's instagram_accounts edge (reachable with the
     * ads-only token). Returns null when no Instagram account is assigned to the
     * ad account — in that case we omit instagram_user_id and Meta delivers the
     * Instagram/Threads placements using the Page's page-backed Instagram identity.
     */
    public function instagramUserId(Integration $integration, string $adAccountId): ?string
    {
        return $this->instagramAccounts($integration, $adAccountId)[0]['id'] ?? null;
    }

    /**
     * List all Instagram accounts available to the ad account (for the picker).
     * Threads delivery uses the same identity, so this list also governs Threads.
     *
     * @return array<int,array{id:string,username:string}>
     */
    public function instagramAccounts(Integration $integration, string $adAccountId): array
    {
        $resp = Http::get($this->acctUrl($adAccountId, '/instagram_accounts'), [
            'fields'       => 'id,username',
            'access_token' => $this->token($integration),
        ]);

        if (! $resp->successful()) {
            return [];
        }

        return collect($resp->json('data') ?? [])
            ->map(fn ($a) => ['id' => (string) ($a['id'] ?? ''), 'username' => (string) ($a['username'] ?? '')])
            ->filter(fn ($a) => $a['id'] !== '')
            ->values()
            ->all();
    }

    private function token(Integration $integration): string
    {
        $token = $integration->access_token;
        if (! $token) {
            throw new \RuntimeException('The Meta Ads connection has no access token. Reconnect Meta Ads.');
        }

        return $token;
    }

    /** @return array<string,mixed> decoded JSON response */
    private function post(string $url, array $params): array
    {
        $resp = Http::asForm()->post($url, $params);
        if ($resp->failed()) {
            $this->throwFriendly($resp);
        }

        return $resp->json() ?? [];
    }

    private function throwFriendly(Response $resp): never
    {
        $err  = $resp->json('error') ?? [];
        $msg  = $err['error_user_msg'] ?? $err['message'] ?? 'Unknown Meta API error';
        $code = $err['code'] ?? $resp->status();

        throw new \RuntimeException("Meta Ads API error ({$code}): {$msg}");
    }

    /** Build an /act_<id>/<edge> URL, tolerating ids with or without the act_ prefix. */
    private function acctUrl(string $adAccountId, string $edge): string
    {
        $acct = str_starts_with($adAccountId, 'act_') ? $adAccountId : 'act_'.$adAccountId;

        return $this->graphUrl('/'.$acct.$edge);
    }

    private function graphUrl(string $path = ''): string
    {
        return 'https://graph.facebook.com/'.$this->graphVersion().$path;
    }

    private function graphVersion(): string
    {
        $version = (string) config('services.meta_ads.graph_version', 'v22.0');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
