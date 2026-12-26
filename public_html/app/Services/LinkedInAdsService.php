<?php

namespace App\Services;

use App\Models\AdCampaign;
use App\Models\Integration;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Thin wrapper over the LinkedIn Marketing (Advertising) API for creating and
 * managing paid campaigns, plus status + reporting.
 *
 * The LinkedIn counterpart to MetaAdsService / TikTokAdsService, deliberately the
 * same shape so the Ads Manager controllers read identically. LinkedIn quirks kept
 * here rather than leaking upward:
 *
 *   1. Hierarchy — LinkedIn is campaign group → campaign → creative. createCampaign()
 *      makes a group + a campaign; the CREATIVE is not created (it requires an
 *      organization page + a sponsored post), so a drafted campaign gets its ad
 *      attached inside LinkedIn Campaign Manager. Meta/TikTok create the full
 *      hierarchy; this is the one intentional gap.
 *   2. Transport — versioned REST (LinkedIn-Version month header) + Rest.li 2.0
 *      protocol: created ids come back in the x-restli-id response header, updates
 *      are POSTs with X-RestLi-Method: PARTIAL_UPDATE, and list/urn query params use
 *      Rest.li encoding (List(urn%3Ali%3A...)), built manually below.
 *   3. Money — budgets are decimal-string major units in the account currency. Our
 *      schema stores minor units (cents) to match Meta, so /100 out and *100 in.
 *   4. Delete — campaigns can't be hard-deleted once they exist; DELETED maps to
 *      ARCHIVED (it stops delivering and leaves the default views).
 *
 * All campaigns are created PAUSED — nothing spends until the user launches them.
 */
class LinkedInAdsService
{
    /** objective => [optimizationTargetType, costType] the campaign runs with. */
    private const OBJECTIVE_MAP = [
        'BRAND_AWARENESS'    => ['MAX_IMPRESSION', 'CPM'],
        'WEBSITE_VISIT'      => ['MAX_CLICK', 'CPC'],
        'ENGAGEMENT'         => ['MAX_CLICK', 'CPC'],
        'VIDEO_VIEW'         => ['MAX_VIDEO_VIEW', 'CPV'],
        'LEAD_GENERATION'    => ['MAX_LEAD', 'CPM'],
        'WEBSITE_CONVERSION' => ['MAX_CONVERSION', 'CPM'],
        'JOB_APPLICANT'      => ['MAX_CLICK', 'CPC'],
    ];

    // ── Campaign mirror ───────────────────────────────────────────────────────

    /**
     * The campaigns that exist on LinkedIn right now for an ad account, shaped to
     * match the Meta/TikTok mirrors. ARCHIVED and CANCELED campaigns are dropped —
     * they are LinkedIn's "deleted".
     */
    public function campaigns(Integration $integration, string $adAccountId, int $pageSize = 100): array
    {
        $resp = $this->request($integration)
            ->get($this->acctUrl($adAccountId, "/adCampaigns?q=search&pageSize={$pageSize}"));
        $data = $this->unwrap($resp);

        return collect($data['elements'] ?? [])
            ->filter(fn (array $c) => ! in_array($c['status'] ?? '', ['ARCHIVED', 'CANCELED'], true))
            ->map(fn (array $c) => [
                'id'   => (string) ($c['id'] ?? ''),
                'name' => (string) ($c['name'] ?? ''),
                // status IS LinkedIn's on/off switch (ACTIVE/PAUSED/DRAFT/COMPLETED) —
                // the field launch/pause writes — so it round-trips reliably.
                'status'           => $this->fromRemoteStatus($c['status'] ?? null),
                'effective_status' => $this->statusDetail($c),
                'objective'        => $c['objectiveType'] ?? null,
                'buying_type'      => null,
                'daily_budget'     => $this->toMinor($c['dailyBudget']['amount'] ?? null),
                'lifetime_budget'  => $this->toMinor($c['totalBudget']['amount'] ?? null),
                'created_time'     => isset($c['changeAuditStamps']['created']['time'])
                    ? date('Y-m-d H:i:s', (int) ($c['changeAuditStamps']['created']['time'] / 1000)) : null,
                'updated_time'     => isset($c['changeAuditStamps']['lastModified']['time'])
                    ? date('Y-m-d H:i:s', (int) ($c['changeAuditStamps']['lastModified']['time'] / 1000)) : null,
            ])
            ->filter(fn (array $c) => $c['id'] !== '')
            ->values()
            ->all();
    }

    // ── Create ────────────────────────────────────────────────────────────────

    /**
     * Create a campaign group + campaign (PAUSED) on LinkedIn and store the campaign
     * id as the local row's remote id.
     *
     * @param  array{locations:array<int,string>,currency:string}  $extra  geo URNs + account currency
     */
    public function createCampaign(Integration $integration, AdCampaign $campaign, array $extra): AdCampaign
    {
        $acct     = $campaign->ad_account_id;
        $acctUrn  = 'urn:li:sponsoredAccount:'.$acct;
        $currency = $extra['currency'] ?: 'USD';

        // 1) Campaign group — the container row in Campaign Manager. ACTIVE is safe:
        //    nothing in it can spend while the campaign itself is paused.
        $groupResp = $this->request($integration)->post($this->acctUrl($acct, '/adCampaignGroups'), [
            'account'     => $acctUrn,
            'name'        => $campaign->name,
            'status'      => 'ACTIVE',
            'runSchedule' => ['start' => now()->valueOf()],
        ]);
        $this->unwrap($groupResp);
        $groupId = $groupResp->header('x-restli-id');
        if ($groupId === '') {
            throw new \RuntimeException('LinkedIn did not return a campaign group id.');
        }

        [$optimization, $costType] = self::OBJECTIVE_MAP[$campaign->objective] ?? ['MAX_CLICK', 'CPC'];

        // 2) Campaign — budget, schedule, objective, geo targeting. PAUSED.
        $body = [
            'account'                => $acctUrn,
            'campaignGroup'          => 'urn:li:sponsoredCampaignGroup:'.$groupId,
            'name'                   => $campaign->name,
            'type'                   => 'SPONSORED_UPDATES',
            'objectiveType'          => $campaign->objective,
            'optimizationTargetType' => $optimization,
            'costType'               => $costType,
            'dailyBudget'            => [
                'amount'       => number_format($campaign->daily_budget / 100, 2, '.', ''),
                'currencyCode' => $currency,
            ],
            'locale'      => ['country' => 'US', 'language' => 'en'],
            'runSchedule' => ['start' => now()->addMinutes(30)->valueOf()],
            'targetingCriteria' => [
                'include' => ['and' => [[
                    'or' => ['urn:li:adTargetingFacet:locations' => array_values($extra['locations'])],
                ]]],
            ],
            'status' => 'PAUSED',
        ];

        $resp = $this->request($integration)->post($this->acctUrl($acct, '/adCampaigns'), $body);
        $this->unwrap($resp);
        $campaignId = $resp->header('x-restli-id');
        if ($campaignId === '') {
            throw new \RuntimeException('LinkedIn did not return a campaign id.');
        }

        $campaign->update(['remote_id' => $campaignId, 'error' => null]);

        return $campaign->fresh();
    }

    // ── Status + reporting ────────────────────────────────────────────────────

    /** Flip a campaign between ACTIVE and PAUSED (DELETED maps to ARCHIVED). */
    public function setCampaignStatus(Integration $integration, string $adAccountId, string $campaignId, string $status): void
    {
        $remote = match (strtoupper($status)) {
            'ACTIVE'  => 'ACTIVE',
            'DELETED' => 'ARCHIVED',
            default   => 'PAUSED',
        };

        $resp = $this->request($integration)
            ->withHeaders(['X-RestLi-Method' => 'PARTIAL_UPDATE'])
            ->post($this->acctUrl($adAccountId, '/adCampaigns/'.$campaignId), [
                'patch' => ['$set' => ['status' => $remote]],
            ]);
        $this->unwrap($resp);
    }

    /**
     * Performance metrics for a campaign, shaped to match the Meta/TikTok insights
     * so the frontend renders all three providers with one code path.
     */
    public function insights(Integration $integration, string $adAccountId, string $campaignId, ?string $since = null, ?string $until = null): array
    {
        $start = \Illuminate\Support\Carbon::parse($since ?? now()->subDays(30)->toDateString());
        $end   = \Illuminate\Support\Carbon::parse($until ?? now()->toDateString());

        // Rest.li 2.0 structured params — built by hand because http_build_query
        // would mangle the List()/(k:v) syntax.
        $query = 'q=analytics&pivot=CAMPAIGN&timeGranularity=ALL'
            .'&dateRange=(start:(year:'.$start->year.',month:'.$start->month.',day:'.$start->day.')'
            .',end:(year:'.$end->year.',month:'.$end->month.',day:'.$end->day.'))'
            .'&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A'.$campaignId.')'
            .'&fields=impressions,clicks,costInLocalCurrency,externalWebsiteConversions,oneClickLeads';

        $resp = $this->request($integration)->get('https://api.linkedin.com/rest/adAnalytics?'.$query);
        $row  = $this->unwrap($resp)['elements'][0] ?? null;
        if (! $row) {
            return [];
        }

        $impressions = $row['impressions'] ?? null;
        $clicks      = $row['clicks'] ?? null;
        $spend       = $row['costInLocalCurrency'] ?? null;

        return array_filter([
            'impressions' => $impressions,
            'clicks'      => $clicks,
            'spend'       => $spend,
            'ctr'         => ($impressions && $clicks !== null)
                ? round($clicks / max(1, $impressions) * 100, 3).'%' : null,
            'conversions' => $row['externalWebsiteConversions'] ?? null,
            'leads'       => $row['oneClickLeads'] ?? null,
        ], fn ($v) => $v !== null);
    }

    // ── Targeting ─────────────────────────────────────────────────────────────

    /**
     * Typeahead search over LinkedIn's location targeting entities — the counterpart
     * to the Meta/TikTok geo pickers. Returns geo URNs as keys.
     *
     * @return array<int,array{key:string,type:string,name:string,label:string,country_code:?string}>
     */
    public function searchGeoLocations(Integration $integration, string $query): array
    {
        $resp = $this->request($integration)->get(
            'https://api.linkedin.com/rest/adTargetingEntities?q=TYPEAHEAD'
            .'&facet=urn%3Ali%3AadTargetingFacet%3Alocations'
            .'&query='.rawurlencode($query)
        );

        return collect($this->unwrap($resp)['elements'] ?? [])
            ->take(15)
            ->map(fn (array $e) => [
                'key'          => (string) ($e['urn'] ?? ''),
                'type'         => 'location',
                'name'         => (string) ($e['name'] ?? ''),
                'label'        => (string) ($e['name'] ?? ''),
                'country_code' => null,
            ])
            ->filter(fn (array $r) => $r['key'] !== '' && $r['name'] !== '')
            ->values()
            ->all();
    }

    /**
     * Resolve country NAMES to LinkedIn geo URNs via the same typeahead. AI drafts
     * can only produce country names/codes, never LinkedIn's URNs — this bridges
     * the two. Unknown names are dropped rather than failing the campaign.
     *
     * @param  array<int,string>  $names
     * @return array<int,string>
     */
    public function countryGeoUrns(Integration $integration, array $names): array
    {
        $urns = [];
        foreach (array_slice($names, 0, 10) as $name) {
            try {
                $match = $this->searchGeoLocations($integration, (string) $name)[0] ?? null;
            } catch (\Throwable) {
                continue;
            }
            if ($match) {
                $urns[] = $match['key'];
            }
        }

        return array_values(array_unique($urns));
    }

    // ── Conversions ───────────────────────────────────────────────────────────

    private function fromRemoteStatus(?string $status): string
    {
        return match (strtoupper((string) $status)) {
            'ACTIVE' => 'ACTIVE',
            default  => 'PAUSED', // PAUSED, DRAFT, COMPLETED — all "not delivering by switch"
        };
    }

    /**
     * Human-readable detail beyond the on/off switch: the DRAFT/COMPLETED states,
     * plus any serving hold LinkedIn reports (budget exhausted, end date passed…).
     */
    private function statusDetail(array $c): ?string
    {
        $status = strtoupper((string) ($c['status'] ?? ''));
        if ($status === 'DRAFT') {
            return 'Draft — needs an ad in Campaign Manager';
        }
        if ($status === 'COMPLETED') {
            return 'Finished';
        }

        $hold = collect($c['servingStatuses'] ?? [])
            ->first(fn ($s) => ! in_array($s, ['RUNNABLE', 'STOPPED'], true));

        return $hold
            ? ucfirst(strtolower(str_replace('_', ' ', (string) $hold)))
            : null;
    }

    /** LinkedIn money is a decimal string in major units; our schema stores cents. */
    private function toMinor(string|int|float|null $major): ?int
    {
        return $major === null ? null : (int) round(((float) $major) * 100);
    }

    // ── Transport ─────────────────────────────────────────────────────────────

    private function request(Integration $integration): PendingRequest
    {
        $token = $integration->access_token;
        if (! $token) {
            throw new \RuntimeException('The LinkedIn Ads connection has no access token. Reconnect LinkedIn Ads.');
        }

        return Http::withToken($token)->withHeaders([
            'LinkedIn-Version'          => (string) config('services.linkedin_ads.api_version', '202606'),
            'X-Restli-Protocol-Version' => '2.0.0',
        ])->asJson();
    }

    /**
     * LinkedIn signals failure via HTTP status + a {message,code} body; surface the
     * message instead of a bare status code.
     *
     * @return array<string,mixed>
     */
    private function unwrap(Response $resp): array
    {
        if ($resp->failed()) {
            $msg = $resp->json('message') ?? 'Unknown LinkedIn Marketing API error.';

            throw new \RuntimeException("LinkedIn Ads API error ({$resp->status()}): {$msg}");
        }

        return $resp->json() ?? [];
    }

    private function acctUrl(string $adAccountId, string $path): string
    {
        return 'https://api.linkedin.com/rest/adAccounts/'.$adAccountId.$path;
    }
}
