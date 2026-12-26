<?php

namespace App\Services;

use App\Integrations\IntegrationManager;
use App\Integrations\Providers\TwitterAdsIntegration;
use App\Integrations\Support\XAdsMcp;
use App\Models\AdCampaign;
use App\Models\Integration;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;

/**
 * Thin wrapper over the X (Twitter) Ads API (ads-api.x.com, v12) for creating and
 * managing paid campaigns, plus status + reporting.
 *
 * The X counterpart to LinkedInAdsService / TikTokAdsService, deliberately the same
 * shape so the Ads Manager controllers read identically. X quirks kept here rather
 * than leaking upward:
 *
 *   1. Hierarchy — campaign (budget + funding instrument) → line item (objective,
 *      placements, bid, schedule) → targeting criteria + promoted tweet. Unlike
 *      LinkedIn, the full hierarchy is created: the "creative" is an existing post.
 *   2. Transport — classic Ads API: parameters go in the QUERY STRING on
 *      GET/POST/PUT/DELETE (JSON bodies are only for the batch endpoints), and
 *      responses are wrapped as {data, request} / errors as {errors:[{code,message}]}.
 *   3. Auth — OAuth 2.0 user tokens that live ~2 hours with single-use refresh
 *      tokens. Every call refreshes on demand (expired or within 2 minutes), and a
 *      401 triggers one refresh + retry. TwitterIntegration::refreshToken() holds
 *      the lock that keeps concurrent refreshes from burning the refresh token.
 *   4. Money — "local micro" amounts (1 unit = 1,000,000 micro). Our schema stores
 *      minor units (cents) like Meta, so micro / 10,000 out and minor * 10,000 in.
 *   5. Stats — the synchronous stats endpoint allows at most 7 days per request on
 *      whole-hour boundaries, so a 30-day window is fetched in 7-day slices and summed.
 *
 * Transport: X's Ads MCP server (App\Integrations\Support\XAdsMcp). The console's
 * "Ads Starter" plan is MCP-only — the REST Ads API answers 403 for this app — so
 * every operation is the matching MCP tool. MCP specifics: campaigns and line items
 * are created as DRAFT and become live only through activate_campaign /
 * activate_line_item; budgets live on the line item; campaigns can be paused but
 * not deleted; promoting an account (FOLLOWERS) is not offered.
 *
 * Nothing spends until the user launches a campaign.
 */
class TwitterAdsService
{
    /** Refresh the access token when it expires within this many seconds. */
    private const REFRESH_LEEWAY_SECONDS = 120;

    /** objective => product_type the line item runs as. */
    private const PRODUCT_TYPES = [
        'REACH'          => 'PROMOTED_TWEETS',
        'ENGAGEMENTS'    => 'PROMOTED_TWEETS',
        'WEBSITE_CLICKS' => 'PROMOTED_TWEETS',
        'VIDEO_VIEWS'    => 'PROMOTED_TWEETS',
    ];

    public function __construct(private readonly IntegrationManager $manager) {}

    // ── Campaign mirror ───────────────────────────────────────────────────────

    /**
     * The campaigns that exist on X right now for an ad account, shaped to match the
     * Meta/TikTok/LinkedIn mirrors. The objective lives on the line items, so it is
     * read from each campaign's first line item.
     *
     * @return array<int,array<string,mixed>>
     */
    public function campaigns(Integration $integration, string $adAccountId): array
    {
        $raw    = $this->paginate($integration, 'list_campaigns', [
            'account_id' => $adAccountId,
            'count'      => 200,
            'with_draft' => true,
        ]);
        $raw    = array_values(array_filter($raw, fn (array $c) => empty($c['deleted'])));
        $lineItems = $this->firstLineItems($integration, $adAccountId, array_column($raw, 'id'));

        return collect($raw)
            ->map(fn (array $c) => [
                'id'               => (string) ($c['id'] ?? ''),
                'name'             => (string) ($c['name'] ?? ''),
                'status'           => $this->fromRemoteStatus($c['entity_status'] ?? null),
                'effective_status' => $this->statusDetail($c),
                'objective'        => $lineItems[(string) ($c['id'] ?? '')]['objective'] ?? null,
                'buying_type'      => null,
                // Budgets live on the line item (ad group) in ads-api v12.
                'daily_budget'     => $this->microToMinor($lineItems[(string) ($c['id'] ?? '')]['daily_budget_amount_local_micro'] ?? $c['daily_budget_amount_local_micro'] ?? null),
                'lifetime_budget'  => $this->microToMinor($lineItems[(string) ($c['id'] ?? '')]['total_budget_amount_local_micro'] ?? $c['total_budget_amount_local_micro'] ?? null),
                'currency'         => $c['currency'] ?? null,
                'created_time'     => $this->timestamp($c['created_at'] ?? null),
                'updated_time'     => $this->timestamp($c['updated_at'] ?? null),
            ])
            ->filter(fn (array $c) => $c['id'] !== '')
            ->sortByDesc('created_time')
            ->values()
            ->all();
    }

    /**
     * campaign id => its first (non-deleted) line item, fetched in chunks of 200
     * campaign ids (the API's limit for campaign_ids).
     *
     * @param  array<int,string>  $campaignIds
     * @return array<string,array<string,mixed>>
     */
    private function firstLineItems(Integration $integration, string $adAccountId, array $campaignIds): array
    {
        $byCampaign = [];

        foreach (array_chunk(array_values(array_filter($campaignIds)), 200) as $chunk) {
            try {
                $items = $this->paginate($integration, 'list_line_items', [
                    'account_id'   => $adAccountId,
                    'campaign_ids' => implode(',', $chunk),
                    'count'        => 1000,
                    'with_draft'   => true,
                ]);
            } catch (\Throwable) {
                // The objective is cosmetic — never fail the whole list over it.
                continue;
            }

            foreach ($items as $li) {
                $cid = (string) ($li['campaign_id'] ?? '');
                if ($cid !== '' && ! isset($byCampaign[$cid])) {
                    $byCampaign[$cid] = $li;
                }
            }
        }

        return $byCampaign;
    }

    // ── Create ────────────────────────────────────────────────────────────────

    /**
     * Create the full hierarchy on X — campaign → line item → location targeting →
     * promoted tweet — PAUSED, storing the remote ids on the local rows:
     * campaign id on the AdCampaign, line item id on its AdSet, promoted-tweet id on
     * its Ad (when there is one; FOLLOWERS campaigns promote the account instead).
     *
     * @param  array{
     *     funding_instrument_id:string,
     *     total_budget_minor:?int,
     *     start_time:?Carbon,
     *     end_time:?Carbon,
     *     locations:array<int,string>,
     *     tweet_id:?string,
     *     promoted_user_id:?string,
     *     ad_set:\App\Models\AdSet,
     *     ad:?\App\Models\Ad,
     * }  $extra
     */
    public function createCampaign(Integration $integration, AdCampaign $campaign, array $extra): AdCampaign
    {
        $acct = (string) $campaign->ad_account_id;

        // 1) Campaign — name + funding instrument. Created as DRAFT by X.
        $created = $this->call($integration, 'create_campaign', [
            'account_id'            => $acct,
            'name'                  => $campaign->name,
            'funding_instrument_id' => $extra['funding_instrument_id'],
        ]);

        $campaignId = (string) ($created['data']['id'] ?? '');
        if ($campaignId === '') {
            throw new \RuntimeException('X did not return a campaign id.');
        }
        $campaign->update(['remote_id' => $campaignId, 'error' => null]);

        // 2) Line item — objective, budget, placement, automatic bidding, schedule.
        //    Created as DRAFT; launching from this tab activates it with the campaign.
        $start = $extra['start_time'] ?? null;
        $start = ($start && $start->isAfter(now()->addMinutes(5))) ? $start : now()->addMinutes(5);

        $lineItem = $this->call($integration, 'create_line_item', [
            'account_id'                      => $acct,
            'campaign_id'                     => $campaignId,
            'name'                            => $campaign->name,
            'objective'                       => $campaign->objective,
            'product_type'                    => self::PRODUCT_TYPES[$campaign->objective] ?? 'PROMOTED_TWEETS',
            'placements'                      => 'ALL_ON_TWITTER',
            'bid_strategy'                    => 'AUTO',
            'daily_budget_amount_local_micro' => $this->minorToMicro($campaign->daily_budget),
            'total_budget_amount_local_micro' => $this->minorToMicro($extra['total_budget_minor'] ?? null),
            'start_time'                      => $this->iso($start),
            'end_time'                        => isset($extra['end_time']) ? $this->iso($extra['end_time']) : null,
        ]);

        $lineItemId = (string) ($lineItem['data']['id'] ?? '');
        if ($lineItemId === '') {
            throw new \RuntimeException('X did not return a line item id.');
        }
        $extra['ad_set']->update(['remote_id' => $lineItemId, 'error' => null]);

        // 3) Location targeting — one criterion per picked location.
        foreach (array_values(array_unique($extra['locations'] ?? [])) as $location) {
            $this->call($integration, 'add_targeting_criterion', [
                'account_id'      => $acct,
                'line_item_id'    => $lineItemId,
                'targeting_type'  => 'LOCATION',
                'targeting_value' => $location,
            ]);
        }

        // 4) The promoted post (enters X's ad review before it can serve).
        if ($extra['ad'] !== null && ! empty($extra['tweet_id'])) {
            $promoted = $this->call($integration, 'promote_post', [
                'account_id'   => $acct,
                'line_item_id' => $lineItemId,
                'tweet_ids'    => $extra['tweet_id'],
            ]);

            $row = $promoted['data'][0] ?? $promoted['data'] ?? [];
            $extra['ad']->update(['remote_id' => isset($row['id']) ? (string) $row['id'] : null, 'error' => null]);
        }

        return $campaign->fresh();
    }

    // ── Status + reporting ────────────────────────────────────────────────────

    /** Set a campaign's entity_status (ACTIVE / PAUSED). */
    public function setCampaignStatus(Integration $integration, string $adAccountId, string $campaignId, string $status): void
    {
        if (strtoupper($status) === 'ACTIVE') {
            $this->call($integration, 'activate_campaign', ['account_id' => $adAccountId, 'campaign_id' => $campaignId]);
        } else {
            $this->call($integration, 'update_campaign', ['account_id' => $adAccountId, 'campaign_id' => $campaignId, 'entity_status' => 'PAUSED']);
        }
    }

    /** Set a line item's entity_status (ACTIVE / PAUSED). */
    public function setLineItemStatus(Integration $integration, string $adAccountId, string $lineItemId, string $status): void
    {
        if (strtoupper($status) === 'ACTIVE') {
            $this->call($integration, 'activate_line_item', ['account_id' => $adAccountId, 'line_item_id' => $lineItemId]);
        } else {
            $this->call($integration, 'update_line_item', ['account_id' => $adAccountId, 'line_item_id' => $lineItemId, 'entity_status' => 'PAUSED']);
        }
    }

    /**
     * X's Ads MCP offers no campaign delete, so "delete" pauses the campaign and
     * the user removes it at ads.x.com if they want it gone.
     */
    public function deleteCampaign(Integration $integration, string $adAccountId, string $campaignId): void
    {
        $this->setCampaignStatus($integration, $adAccountId, $campaignId, 'PAUSED');
    }

    /**
     * Performance metrics for a campaign over the last 30 days, flat, shaped like the
     * other providers' insights so the panel renders them as chips. Empty when the
     * campaign never delivered.
     *
     * @return array<string,int|float>
     */
    public function insights(Integration $integration, string $adAccountId, string $campaignId, int $days = 30): array
    {
        $end    = now()->utc()->startOfHour();
        $cursor = $end->copy()->subDays($days);

        $sums = [];
        // ≤7 days per request, whole hours, end exclusive.
        while ($cursor->lt($end)) {
            $sliceEnd = $cursor->copy()->addDays(7)->min($end);

            $resp = $this->call($integration, 'get_account_stats', [
                'account_id'    => $adAccountId,
                'entity'        => 'CAMPAIGN',
                'entity_ids'    => $campaignId,
                'start_time'    => $this->iso($cursor),
                'end_time'      => $this->iso($sliceEnd),
                'granularity'   => 'TOTAL',
                'metric_groups' => 'ENGAGEMENT,BILLING,VIDEO',
                'placement'     => 'ALL_ON_TWITTER',
            ]);

            $metrics = $resp['data'][0]['id_data'][0]['metrics'] ?? [];
            foreach ((array) $metrics as $name => $values) {
                $sum = $this->sumMetric($values);
                if ($sum !== null) {
                    $sums[$name] = ($sums[$name] ?? 0) + $sum;
                }
            }

            $cursor = $sliceEnd;
        }

        $impressions = (int) ($sums['impressions'] ?? 0);
        $engagements = (int) ($sums['engagements'] ?? 0);
        $clicks      = (int) ($sums['clicks'] ?? 0);
        $spend       = ($sums['billed_charge_local_micro'] ?? 0) / 1_000_000;

        if ($impressions === 0 && $spend == 0 && $engagements === 0) {
            return [];
        }

        return [
            'impressions'     => $impressions,
            'engagements'     => $engagements,
            'clicks'          => $clicks,
            'link_clicks'     => (int) ($sums['url_clicks'] ?? 0),
            'spend'           => round($spend, 2),
            'video_views'     => (int) ($sums['video_total_views'] ?? 0),
            'follows'         => (int) ($sums['follows'] ?? 0),
            'likes'           => (int) ($sums['likes'] ?? 0),
            'retweets'        => (int) ($sums['retweets'] ?? 0),
            'replies'         => (int) ($sums['replies'] ?? 0),
            'ctr'             => $impressions > 0 ? round($clicks / $impressions * 100, 2) : 0,
            'cpc'             => $clicks > 0 ? round($spend / $clicks, 2) : 0,
            'cpm'             => $impressions > 0 ? round($spend / $impressions * 1000, 2) : 0,
            'engagement_rate' => $impressions > 0 ? round($engagements / $impressions * 100, 2) : 0,
        ];
    }

    // ── Supporting lookups for the create form ────────────────────────────────

    /**
     * The account's usable funding instruments (what a campaign is billed to).
     *
     * @return array<int,array{id:string,name:string,description:?string,currency:?string,type:?string}>
     */
    public function fundingInstruments(Integration $integration, string $adAccountId): array
    {
        $items = $this->paginate($integration, 'list_funding_instruments', [
            'account_id' => $adAccountId,
            'count'      => 200,
        ]);

        return collect($items)
            ->filter(fn (array $f) => empty($f['deleted'])
                && strtoupper((string) ($f['entity_status'] ?? 'ACTIVE')) === 'ACTIVE'
                && ($f['able_to_fund'] ?? true) !== false)
            ->map(fn (array $f) => [
                'id'          => (string) $f['id'],
                'name'        => (string) ($f['name'] ?? $f['description'] ?? $f['type'] ?? $f['id']),
                'description' => $f['description'] ?? null,
                'currency'    => $f['currency'] ?? null,
                'type'        => $f['type'] ?? null,
            ])
            ->values()
            ->all();
    }

    /**
     * Recent published posts of the account's promotable user(s) — the posts a
     * campaign can promote.
     *
     * @return array<int,array{id:string,text:string,created_at:?string,user_id:string}>
     */
    public function promotablePosts(Integration $integration, string $adAccountId, int $count = 20): array
    {
        $tweets = $this->call($integration, 'list_account_posts', [
            'account_id'    => $adAccountId,
            'tweet_type'    => 'PUBLISHED',
            'timeline_type' => 'ALL',
            'count'         => $count,
            'trim_user'     => true,
        ])['data'] ?? [];

        $posts = [];
        foreach ((array) $tweets as $t) {
            $id = (string) ($t['id_str'] ?? $t['tweet_id'] ?? $t['id'] ?? '');
            if ($id === '') {
                continue;
            }
            $posts[] = [
                'id'         => $id,
                'text'       => (string) ($t['full_text'] ?? $t['text'] ?? $t['name'] ?? ''),
                'created_at' => $this->timestamp($t['created_at'] ?? null),
                'user_id'    => (string) ($t['user']['id_str'] ?? $t['user_id'] ?? $integration->provider_identifier ?? ''),
            ];
        }

        return collect($posts)->unique('id')->sortByDesc('created_at')->values()->all();
    }

    /**
     * Country search for location targeting. Keys are X's targeting values.
     *
     * @return array<int,array{key:string,name:string,country_code:?string}>
     */
    public function searchLocations(Integration $integration, string $query): array
    {
        $data = $this->call($integration, 'search_targeting_locations', [
            'location_type' => 'COUNTRIES',
            'q'             => $query,
            'count'         => 15,
        ])['data'] ?? [];

        return collect($data)
            ->map(fn (array $l) => [
                'key'          => (string) ($l['targeting_value'] ?? ''),
                'name'         => (string) ($l['name'] ?? ''),
                'country_code' => $l['country_code'] ?? null,
            ])
            ->filter(fn (array $l) => $l['key'] !== '' && $l['name'] !== '')
            ->values()
            ->all();
    }

    // ── Auth ──────────────────────────────────────────────────────────────────

    /**
     * Refresh the connection's access token when it has expired or is about to
     * (X OAuth 2.0 tokens live ~2 hours). Mutates and returns the same model.
     */
    public function ensureFreshToken(Integration $integration, bool $force = false): Integration
    {
        $expires = $integration->token_expiration;
        $due     = $force || ($expires !== null
            && Carbon::parse($expires)->lte(now()->addSeconds(self::REFRESH_LEEWAY_SECONDS)));

        if (! $due) {
            return $integration;
        }
        if (! $integration->refresh_token) {
            throw new \RuntimeException('The X (Twitter) Ads connection has expired. Reconnect X (Twitter) Ads on the Integrations page.');
        }

        $provider = $this->manager->forIntegration($integration);
        if (! $provider instanceof TwitterAdsIntegration) {
            throw new \RuntimeException('The X (Twitter) Ads provider is not available.');
        }

        try {
            return $provider->refreshToken($integration);
        } catch (\Throwable $e) {
            throw new \RuntimeException('Could not refresh the X (Twitter) Ads login — reconnect X (Twitter) Ads on the Integrations page. ('.$e->getMessage().')');
        }
    }

    // ── Transport ─────────────────────────────────────────────────────────────

    /**
     * One Ads operation through X's Ads MCP server: fresh token, one refresh +
     * retry on 401, X's own error message surfaced on failure.
     *
     * @param  array<string,mixed>  $args
     * @return array<string,mixed>
     */
    private function call(Integration $integration, string $tool, array $args = []): array
    {
        $this->ensureFreshToken($integration);

        try {
            return XAdsMcp::call($this->token($integration), $tool, $args);
        } catch (\RuntimeException $e) {
            if ($e->getCode() !== XAdsMcp::UNAUTHORIZED || ! $integration->refresh_token) {
                throw $e;
            }
        }

        $this->ensureFreshToken($integration, force: true);

        return XAdsMcp::call($this->token($integration), $tool, $args);
    }

    private function token(Integration $integration): string
    {
        $token = $integration->access_token;
        if (! $token) {
            throw new \RuntimeException('The X (Twitter) Ads connection has no access token. Reconnect X (Twitter) Ads.');
        }

        return (string) $token;
    }

    /**
     * All pages of a cursor-paginated list tool (bounded, to stay well inside
     * the rate limits).
     *
     * @param  array<string,mixed>  $args
     * @return array<int,array<string,mixed>>
     */
    private function paginate(Integration $integration, string $tool, array $args, int $maxPages = 10): array
    {
        $out    = [];
        $cursor = null;
        $page   = 0;

        do {
            $resp   = $this->call($integration, $tool, $args + array_filter(['cursor' => $cursor]));
            $out    = array_merge($out, array_values((array) ($resp['data'] ?? [])));
            $cursor = $resp['next_cursor'] ?? null;
        } while ($cursor && ++$page < $maxPages);

        return $out;
    }

    // ── Conversions ───────────────────────────────────────────────────────────

    private function fromRemoteStatus(?string $status): string
    {
        return match (strtoupper((string) $status)) {
            'ACTIVE' => 'ACTIVE',
            'DRAFT'  => 'DRAFT',
            default  => 'PAUSED',
        };
    }

    /** Why a campaign isn't delivering, when X says so (reasons_not_servable). */
    private function statusDetail(array $c): ?string
    {
        $reasons = (array) ($c['reasons_not_servable'] ?? []);
        $reason  = collect($reasons)->first(fn ($r) => ! in_array($r, ['PAUSED_BY_ADVERTISER'], true));

        return $reason ? ucfirst(strtolower(str_replace('_', ' ', (string) $reason))) : null;
    }

    /** Sum a stats metric: an array of per-bucket values (nulls skipped) or null. */
    private function sumMetric(mixed $values): int|float|null
    {
        if ($values === null) {
            return null;
        }
        if (! is_array($values)) {
            return is_numeric($values) ? $values + 0 : null;
        }

        $nums = array_filter($values, fn ($v) => is_numeric($v));

        return $nums === [] ? null : array_sum($nums);
    }

    /** X money is local micro (1e6 per unit); our schema stores minor units (cents). */
    private function microToMinor(int|float|string|null $micro): ?int
    {
        return $micro === null ? null : (int) round(((float) $micro) / 10_000);
    }

    private function minorToMicro(?int $minor): ?int
    {
        return $minor === null ? null : $minor * 10_000;
    }

    private function iso(Carbon $time): string
    {
        return $time->copy()->utc()->format('Y-m-d\TH:i:s\Z');
    }

    private function timestamp(?string $value): ?string
    {
        if (! $value) {
            return null;
        }
        try {
            return Carbon::parse($value)->utc()->format('Y-m-d H:i:s');
        } catch (\Throwable) {
            return null;
        }
    }
}
