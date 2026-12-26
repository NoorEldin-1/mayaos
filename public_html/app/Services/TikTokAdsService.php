<?php

namespace App\Services;

use App\Models\Ad;
use App\Models\AdCampaign;
use App\Models\AdSet;
use App\Models\Integration;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Thin wrapper over the TikTok Marketing API for creating and managing paid ad
 * objects: campaign → ad group → ad, plus status + reporting.
 *
 * The TikTok counterpart to MetaAdsService, and deliberately mirrors its shape so
 * AdsController/AdsManagerController logic reads the same for both providers.
 * Four things differ from Meta and are handled here rather than leaking upward:
 *
 *   1. Transport — JSON bodies + an Access-Token header, not form params + a token
 *      query arg. Every response is HTTP 200; failure is signalled by a non-zero
 *      body `code`, so ->throw() alone never catches an API error.
 *   2. Status — TikTok uses ENABLE/DISABLE, not ACTIVE/PAUSED. Mapped at the edge
 *      so the DB keeps Meta's vocabulary for both providers.
 *   3. Budgets — TikTok expects WHOLE currency units (50.00 = $50). Our schema
 *      stores minor units (cents) to match Meta, so every budget is /100 on the way
 *      out and *100 on the way back.
 *   4. Scoping — nearly every call needs advertiser_id, where Meta encodes the ad
 *      account in the URL path.
 *
 * All objects are created PAUSED (DISABLE) — nothing spends until the user
 * explicitly activates the campaign.
 */
class TikTokAdsService
{
    /** Fields hydrated when mirroring campaigns back from TikTok. */
    private const CAMPAIGN_FIELDS = [
        'campaign_id', 'campaign_name', 'objective_type', 'budget', 'budget_mode',
        'operation_status', 'secondary_status', 'create_time', 'modify_time',
    ];

    /** Metrics pulled for campaign reporting. Mapped to Meta's names in insights(). */
    private const REPORT_METRICS = [
        'spend', 'impressions', 'reach', 'clicks', 'ctr', 'cpc', 'cpm', 'conversion',
    ];

    // ── Campaign ──────────────────────────────────────────────────────────────

    /** Create the campaign object on TikTok and store its remote id. */
    public function createCampaign(Integration $integration, AdCampaign $campaign): AdCampaign
    {
        $params = [
            'advertiser_id'    => $this->advertiserId($campaign->ad_account_id),
            'campaign_name'    => $campaign->name,
            'objective_type'   => $campaign->objective,
            'operation_status' => $this->toRemoteStatus($campaign->status),
        ];

        if ($campaign->daily_budget) {
            $params['budget_mode'] = 'BUDGET_MODE_DAY';
            $params['budget']      = $this->toMajor($campaign->daily_budget);
        } elseif ($campaign->lifetime_budget) {
            $params['budget_mode'] = 'BUDGET_MODE_TOTAL';
            $params['budget']      = $this->toMajor($campaign->lifetime_budget);
        } else {
            // No campaign-level budget: the budget lives on each ad group instead.
            $params['budget_mode'] = 'BUDGET_MODE_INFINITE';
        }

        $data = $this->post($integration, '/campaign/create/', $params);

        $campaign->update(['remote_id' => $data['campaign_id'] ?? null, 'error' => null]);

        return $campaign->fresh();
    }

    /** Mirror the campaigns that exist on TikTok right now for an advertiser. */
    public function campaigns(Integration $integration, string $adAccountId, int $pageSize = 100): array
    {
        $data = $this->get($integration, '/campaign/get/', [
            'advertiser_id' => $this->advertiserId($adAccountId),
            'fields'        => self::CAMPAIGN_FIELDS,
            'page_size'     => $pageSize,
        ]);

        return collect($data['list'] ?? [])
            ->map(fn (array $c) => [
                'id'   => (string) ($c['campaign_id'] ?? ''),
                'name' => (string) ($c['campaign_name'] ?? ''),
                // operation_status is TikTok's on/off switch — the exact field
                // setCampaignStatus() writes — so it is the source of truth for whether
                // a campaign is live, and round-trips changes made inside TikTok Ads
                // Manager too.
                'status'           => $this->fromRemoteStatus($c['operation_status'] ?? null),
                // secondary_status is diagnostic detail (BUDGET_EXCEED, NOT_START…), NOT
                // an on/off state — it must never decide the launch/pause toggle.
                'effective_status' => $this->statusDetail($c['secondary_status'] ?? null),
                'objective'        => $c['objective_type'] ?? null,
                'buying_type'      => null,
                'daily_budget'     => ($c['budget_mode'] ?? null) === 'BUDGET_MODE_DAY'
                    ? $this->toMinor($c['budget'] ?? null) : null,
                'lifetime_budget'  => ($c['budget_mode'] ?? null) === 'BUDGET_MODE_TOTAL'
                    ? $this->toMinor($c['budget'] ?? null) : null,
                'created_time'     => $c['create_time'] ?? null,
                'updated_time'     => $c['modify_time'] ?? null,
            ])
            ->filter(fn (array $c) => $c['id'] !== '')
            ->values()
            ->all();
    }

    // ── Ad group (Meta's "ad set") ────────────────────────────────────────────

    /** Create the ad group: budget, schedule, optimization, targeting + placements. */
    public function createAdSet(Integration $integration, AdSet $set): AdSet
    {
        $campaign  = $set->campaign;
        $targeting = $set->targeting ?? [];

        $params = [
            'advertiser_id'     => $this->advertiserId($campaign->ad_account_id),
            'campaign_id'       => $campaign->remote_id,
            'adgroup_name'      => $set->name,
            'promotion_type'    => $targeting['promotion_type'] ?? 'WEBSITE',
            'placement_type'    => 'PLACEMENT_TYPE_NORMAL',
            'placements'        => $this->placements($set),
            'billing_event'     => $set->billing_event ?: 'CPC',
            'optimization_goal' => $set->optimization_goal ?: 'CLICK',
            'bid_type'          => $set->bid_strategy ?: 'BID_TYPE_NO_BID',
            'operation_status'  => $this->toRemoteStatus($set->status),
        ];

        // Budget. Under a campaign-level budget the ad group carries none.
        if ($set->daily_budget) {
            $params['budget_mode'] = 'BUDGET_MODE_DAY';
            $params['budget']      = $this->toMajor($set->daily_budget);
        } elseif ($set->lifetime_budget) {
            $params['budget_mode'] = 'BUDGET_MODE_TOTAL';
            $params['budget']      = $this->toMajor($set->lifetime_budget);
        }

        // Schedule. TikTok always requires a start time and wants "Y-m-d H:i:s".
        $start = $set->start_time ?? now()->addMinutes(30);
        $params['schedule_start_time'] = $start->format('Y-m-d H:i:s');

        if ($set->end_time) {
            $params['schedule_type']     = 'SCHEDULE_START_END';
            $params['schedule_end_time'] = $set->end_time->format('Y-m-d H:i:s');
        } else {
            $params['schedule_type'] = 'SCHEDULE_FROM_NOW';
        }

        // Targeting. TikTok requires at least one location; default to US like Meta.
        $params['location_ids'] = array_values($targeting['location_ids'] ?? ['6252001']);

        if (! empty($targeting['age_groups']))  $params['age_groups']  = array_values($targeting['age_groups']);
        if (! empty($targeting['gender']))      $params['gender']      = $targeting['gender'];
        if (! empty($targeting['languages']))   $params['languages']   = array_values($targeting['languages']);
        if (! empty($targeting['interest_category_ids'])) {
            $params['interest_category_ids'] = array_values($targeting['interest_category_ids']);
        }

        $data = $this->post($integration, '/adgroup/create/', $params);

        $set->update(['remote_id' => $data['adgroup_id'] ?? null, 'error' => null]);

        return $set->fresh();
    }

    // ── Ad ────────────────────────────────────────────────────────────────────

    /**
     * Create the ad. Unlike Meta there is no separate creative object — the creative
     * is inlined on the ad itself.
     *
     * `$ad->creative` supports:
     *   - ['video_id', 'image_ids', 'ad_text', 'call_to_action', 'landing_page_url',
     *      'identity_id', 'identity_type', 'display_name']
     *
     * An identity is required: it's the TikTok account the ad is shown as. We fall
     * back to the advertiser's own identity when none was chosen.
     */
    public function createAd(Integration $integration, Ad $ad): Ad
    {
        $set          = $ad->adSet;
        $campaign     = $set->campaign;
        $advertiserId = $this->advertiserId($campaign->ad_account_id);
        $spec         = $ad->creative ?? [];

        $identity = $this->resolveIdentity($integration, $advertiserId, $spec);

        $creative = array_filter([
            'ad_name'          => $ad->name,
            'identity_id'      => $identity['id'] ?? null,
            'identity_type'    => $identity['type'] ?? null,
            'ad_format'        => $spec['ad_format'] ?? 'SINGLE_VIDEO',
            'video_id'         => $spec['video_id'] ?? null,
            'image_ids'        => $spec['image_ids'] ?? null,
            'ad_text'          => $spec['ad_text'] ?? $spec['message'] ?? null,
            'call_to_action'   => $spec['call_to_action'] ?? 'LEARN_MORE',
            'landing_page_url' => $spec['landing_page_url'] ?? $spec['link'] ?? null,
            'display_name'     => $spec['display_name'] ?? null,
        ], fn ($v) => $v !== null && $v !== []);

        $data = $this->post($integration, '/ad/create/', [
            'advertiser_id' => $advertiserId,
            'adgroup_id'    => $set->remote_id,
            'creatives'     => [$creative],
        ]);

        $ad->update([
            'remote_id'          => $data['ad_ids'][0] ?? null,
            'remote_creative_id' => null, // TikTok has no standalone creative object.
            'error'              => null,
        ]);

        return $ad->fresh();
    }

    // ── Status + reporting ────────────────────────────────────────────────────

    /**
     * Flip a campaign between ACTIVE and PAUSED (or delete it).
     *
     * TikTok scopes status changes by object type and advertiser, where Meta can POST
     * to a bare object id — hence the extra arguments.
     */
    public function setCampaignStatus(Integration $integration, string $adAccountId, string $campaignId, string $status): void
    {
        $this->post($integration, '/campaign/status/update/', [
            'advertiser_id'    => $this->advertiserId($adAccountId),
            'campaign_ids'     => [$campaignId],
            'operation_status' => $this->toRemoteStatus($status),
        ]);
    }

    public function setAdGroupStatus(Integration $integration, string $adAccountId, string $adGroupId, string $status): void
    {
        $this->post($integration, '/adgroup/status/update/', [
            'advertiser_id'    => $this->advertiserId($adAccountId),
            'adgroup_ids'      => [$adGroupId],
            'operation_status' => $this->toRemoteStatus($status),
        ]);
    }

    /**
     * Read performance metrics for a campaign, shaped to match MetaAdsService::insights
     * so the frontend renders both providers with one code path.
     */
    public function insights(Integration $integration, string $adAccountId, string $campaignId, ?string $since = null, ?string $until = null): array
    {
        $data = $this->get($integration, '/report/integrated/get/', [
            'advertiser_id' => $this->advertiserId($adAccountId),
            'report_type'   => 'BASIC',
            'data_level'    => 'AUCTION_CAMPAIGN',
            'dimensions'    => ['campaign_id'],
            'metrics'       => self::REPORT_METRICS,
            'start_date'    => $since ?? now()->subDays(30)->toDateString(),
            'end_date'      => $until ?? now()->toDateString(),
            'filters'       => [[
                'field_name'    => 'campaign_ids',
                'filter_type'   => 'IN',
                'filter_value'  => json_encode([$campaignId]),
            ]],
        ]);

        $row = collect($data['list'] ?? [])->first();
        if (! $row) {
            return [];
        }

        $m = $row['metrics'] ?? [];

        return array_filter([
            'impressions' => $m['impressions'] ?? null,
            'reach'       => $m['reach'] ?? null,
            'clicks'      => $m['clicks'] ?? null,
            'spend'       => $m['spend'] ?? null,
            'cpc'         => $m['cpc'] ?? null,
            'ctr'         => $m['ctr'] ?? null,
            'cpm'         => $m['cpm'] ?? null,
        ], fn ($v) => $v !== null);
    }

    // ── Targeting + creative helpers ──────────────────────────────────────────

    /**
     * Search TikTok's targeting regions for the location picker — the counterpart to
     * MetaAdsService::searchGeoLocations. TikTok has no query endpoint, so the full
     * region list is fetched and filtered locally.
     *
     * @return array<int,array{key:string,type:string,name:string,label:string,country_code:?string}>
     */
    public function searchGeoLocations(Integration $integration, string $adAccountId, string $query): array
    {
        $data = $this->get($integration, '/tool/region/', [
            'advertiser_id'  => $this->advertiserId($adAccountId),
            'placements'     => ['PLACEMENT_TIKTOK'],
            'objective_type' => 'TRAFFIC',
        ]);

        $needle = mb_strtolower(trim($query));

        return collect($data['region_info'] ?? [])
            ->filter(fn (array $r) => $needle === ''
                || str_contains(mb_strtolower((string) ($r['name'] ?? '')), $needle))
            ->take(15)
            ->map(fn (array $r) => [
                'key'          => (string) ($r['location_id'] ?? ''),
                'type'         => (string) ($r['level'] ?? 'COUNTRY'),
                'name'         => (string) ($r['name'] ?? ''),
                'label'        => (string) ($r['name'] ?? ''),
                'country_code' => $r['region_code'] ?? null,
            ])
            ->filter(fn (array $r) => $r['key'] !== '' && $r['name'] !== '')
            ->values()
            ->all();
    }

    /**
     * Resolve ISO-3166 alpha-2 country codes to TikTok location ids.
     *
     * Meta targets countries by their ISO code directly; TikTok requires its own
     * numeric location ids. AI-drafted campaigns can only produce ISO codes, so this
     * bridges the two. Unknown codes are dropped rather than failing the campaign.
     *
     * @param  array<int,string>  $isoCodes
     * @return array<int,string>
     */
    public function countryLocationIds(Integration $integration, string $adAccountId, array $isoCodes): array
    {
        if (empty($isoCodes)) {
            return [];
        }

        $wanted = collect($isoCodes)->map(fn ($c) => strtoupper(trim((string) $c)))->filter()->unique();

        // The region list is large and stable — cache it per advertiser.
        $regions = Cache::remember(
            'tiktok_ads:regions:'.$this->advertiserId($adAccountId),
            3600,
            fn () => $this->get($integration, '/tool/region/', [
                'advertiser_id'  => $this->advertiserId($adAccountId),
                'placements'     => ['PLACEMENT_TIKTOK'],
                'objective_type' => 'TRAFFIC',
            ])['region_info'] ?? [],
        );

        return collect($regions)
            ->filter(fn (array $r) => $wanted->contains(strtoupper((string) ($r['region_code'] ?? ''))))
            ->pluck('location_id')
            ->map(fn ($id) => (string) $id)
            ->filter()
            ->unique()
            ->values()
            ->all();
    }

    /**
     * List the TikTok identities an ad can run as — the counterpart to Meta's
     * instagram_accounts picker.
     *
     * @return array<int,array{id:string,type:string,username:string}>
     */
    public function identities(Integration $integration, string $adAccountId): array
    {
        $data = $this->get($integration, '/identity/get/', [
            'advertiser_id' => $this->advertiserId($adAccountId),
        ]);

        return collect($data['identity_list'] ?? [])
            ->map(fn (array $i) => [
                'id'       => (string) ($i['identity_id'] ?? ''),
                'type'     => (string) ($i['identity_type'] ?? 'CUSTOMIZED_USER'),
                'username' => (string) ($i['display_name'] ?? $i['identity_id'] ?? ''),
            ])
            ->filter(fn (array $i) => $i['id'] !== '')
            ->values()
            ->all();
    }

    /**
     * Pick the identity for an ad: the explicit choice, else the advertiser's first
     * available one. TikTok rejects ad creation without one.
     *
     * @return array{id:?string,type:?string}
     */
    private function resolveIdentity(Integration $integration, string $advertiserId, array $spec): array
    {
        if (! empty($spec['identity_id'])) {
            return [
                'id'   => (string) $spec['identity_id'],
                'type' => (string) ($spec['identity_type'] ?? 'CUSTOMIZED_USER'),
            ];
        }

        $first = $this->identities($integration, $advertiserId)[0] ?? null;

        if ($first === null) {
            throw new \RuntimeException(
                'This TikTok ad account has no identity to run ads as. Create one in TikTok Ads Manager '
                .'(Assets → Identities), or connect a TikTok account to the ad account, then try again.'
            );
        }

        return ['id' => $first['id'], 'type' => $first['type']];
    }

    /**
     * TikTok's only placement for this integration is its own feed. Pangle and Global
     * App Bundle are deliberately excluded — they serve on third-party inventory and
     * need separate opt-in.
     *
     * @return array<int,string>
     */
    private function placements(AdSet $set): array
    {
        return ['PLACEMENT_TIKTOK'];
    }

    // ── Conversions ───────────────────────────────────────────────────────────

    /** Our schema stores Meta-style minor units (cents); TikTok wants whole units. */
    private function toMajor(int $minor): float
    {
        return round($minor / 100, 2);
    }

    /** @param  string|int|float|null  $major */
    private function toMinor($major): ?int
    {
        return $major === null ? null : (int) round(((float) $major) * 100);
    }

    /** ACTIVE/PAUSED (our vocabulary, shared with Meta) → ENABLE/DISABLE (TikTok's). */
    private function toRemoteStatus(?string $status): string
    {
        return match (strtoupper((string) $status)) {
            'ACTIVE'  => 'ENABLE',
            'DELETED' => 'DELETE',
            default   => 'DISABLE',
        };
    }

    private function fromRemoteStatus(?string $status): string
    {
        return match (strtoupper((string) $status)) {
            'ENABLE' => 'ACTIVE',
            'DELETE' => 'DELETED',
            default  => 'PAUSED',
        };
    }

    /**
     * Human-readable detail from TikTok's secondary_status, or null when it adds
     * nothing over the on/off status.
     *
     * secondary_status explains WHY a campaign isn't delivering (out of budget, not
     * started yet, in review…) rather than whether it is switched on. The ENABLE /
     * DISABLE / DELETE values just restate operation_status, so they are dropped —
     * only the informative ones survive, e.g. CAMPAIGN_STATUS_BUDGET_EXCEED →
     * "Budget exceeded".
     */
    private function statusDetail(?string $secondary): ?string
    {
        $key = strtoupper((string) $secondary);
        $key = str_replace(['CAMPAIGN_STATUS_', 'ADVERTISER_'], '', $key);

        // These only mirror operation_status — no extra signal for the user.
        if (in_array($key, ['ENABLE', 'DISABLE', 'DELETE', ''], true)) {
            return null;
        }

        return match ($key) {
            'BUDGET_EXCEED'    => 'Budget exceeded',
            'NOT_START'        => 'Scheduled — not started',
            'TIME_DONE'        => 'Finished',
            'AUDIT'            => 'In review',
            'AUDIT_DENY'       => 'Rejected',
            'CONTRACT_PENDING' => 'Contract pending',
            default            => ucfirst(strtolower(str_replace('_', ' ', $key))),
        };
    }

    /** TikTok identifies ad accounts by a bare numeric advertiser_id (no act_ prefix). */
    private function advertiserId(string $adAccountId): string
    {
        return str_starts_with($adAccountId, 'act_')
            ? substr($adAccountId, 4)
            : $adAccountId;
    }

    // ── Transport ─────────────────────────────────────────────────────────────

    private function request(Integration $integration): PendingRequest
    {
        $token = $integration->access_token;
        if (! $token) {
            throw new \RuntimeException('The TikTok Ads connection has no access token. Reconnect TikTok Ads.');
        }

        return Http::withHeaders(['Access-Token' => $token]);
    }

    /** @return array<string,mixed> */
    private function post(Integration $integration, string $path, array $body): array
    {
        $resp = $this->request($integration)
            ->asJson()
            ->post($this->apiUrl($path), $body);

        return $this->unwrap($resp->json() ?? []);
    }

    /**
     * GET an endpoint. Array values are JSON-encoded, which is how the Marketing API
     * expects list/object filters on query strings.
     *
     * @return array<string,mixed>
     */
    private function get(Integration $integration, string $path, array $query): array
    {
        $encoded = collect($query)
            ->map(fn ($v) => is_array($v) ? json_encode($v) : $v)
            ->all();

        $resp = $this->request($integration)->get($this->apiUrl($path), $encoded);

        return $this->unwrap($resp->json() ?? []);
    }

    /**
     * The Marketing API returns HTTP 200 even for failures and signals the real
     * outcome via the body's `code`, so errors are unwrapped here rather than left
     * to the HTTP layer.
     *
     * @return array<string,mixed>
     */
    private function unwrap(array $resp): array
    {
        $code = (int) ($resp['code'] ?? -1);

        if ($code !== 0) {
            $message = $resp['message'] ?? 'Unknown TikTok Marketing API error.';
            throw new \RuntimeException("TikTok Ads API error ({$code}): {$message}");
        }

        return $resp['data'] ?? [];
    }

    private function apiUrl(string $path): string
    {
        return 'https://business-api.tiktok.com/open_api/'.$this->apiVersion().$path;
    }

    private function apiVersion(): string
    {
        $version = (string) config('services.tiktok_ads.api_version', 'v1.3');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
