<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Integrations\Support\InsightsUnavailable;
use App\Models\Integration;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

/**
 * LinkedIn COMPANY PAGE INSIGHTS via the Community Management API.
 *
 * Deliberately a SEPARATE connection from LinkedInIntegration (organic posting)
 * and LinkedInAdsIntegration (paid ads), for two reasons:
 *
 *   1. Community Management API is granted per LinkedIn app, and the app that
 *      carries it is not the app used for organic posting — so this connection
 *      needs its own client_id/secret and its own callback path. Sharing the
 *      callback would make the token exchange ambiguous, since the identifier in
 *      /integrations/callback/{identifier} is what selects the credentials.
 *   2. The subject is different: posting acts as a *person*
 *      (urn:li:person:...), while insights describe an *organization*
 *      (urn:li:organization:...). One token cannot represent both.
 *
 * It never publishes — it exists purely to feed the Page Insights tab.
 */
class LinkedInPageIntegration extends AbstractIntegration
{
    /**
     * r_organization_social  — read the organization's posts and their engagement
     * rw_organization_admin  — list administered Pages and read their reporting
     */
    private const SCOPES = 'r_organization_social rw_organization_admin';

    private const AUTH_URL  = 'https://www.linkedin.com/oauth/v2/authorization';
    private const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
    private const REST_BASE = 'https://api.linkedin.com/rest';

    public function identifier(): string
    {
        return 'linkedin_page_insights';
    }

    /** History and UI labels follow the platform, not the connection type. */
    public function insightsPlatform(): string
    {
        return 'linkedin';
    }

    public function name(): string
    {
        return 'LinkedIn Page Insights';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/linkedin_page_insights';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('linkedin_page_insights_oauth_state', $state);

        return self::AUTH_URL.'?'.http_build_query([
            'response_type' => 'code',
            'client_id'     => config('services.linkedin_page.client_id'),
            'redirect_uri'  => $this->callbackUrl(),
            'scope'         => self::SCOPES,
            'state'         => $state,
        ]);
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('linkedin_page_insights_oauth_state');
        if (! $expected || $expected !== ($params['state'] ?? null)) {
            abort(403, 'Invalid OAuth state.');
        }

        $resp = Http::asForm()->post(self::TOKEN_URL, [
            'grant_type'    => 'authorization_code',
            'code'          => $params['code'] ?? '',
            'redirect_uri'  => $this->callbackUrl(),
            'client_id'     => config('services.linkedin_page.client_id'),
            'client_secret' => config('services.linkedin_page.client_secret'),
        ])->throw()->json();

        $token = $resp['access_token'] ?? null;
        abort_if($token === null, 502, 'LinkedIn did not return an access token.');

        $pages = $this->discoverPages($token);

        abort_if(
            $pages === [],
            422,
            'This LinkedIn account does not administer any Company Page. '
            .'Add it as an admin of the Page (Page → Admin tools → Manage admins), then connect again.'
        );

        $primary = $pages[0];

        return [
            'name'                => $primary['name'],
            'username'            => $primary['vanity_name'] ?? $primary['name'],
            'profile_picture'     => $primary['logo'] ?? null,
            'provider_identifier' => (string) $primary['id'],
            'access_token'        => $token,
            'refresh_token'       => $resp['refresh_token'] ?? null,
            'token_expiration'    => isset($resp['expires_in'])
                ? now()->addSeconds($resp['expires_in'])->toDateTimeString()
                : null,
            'additional_settings' => [
                'pages'            => $pages,
                'selected_page_id' => $primary['id'],
            ],
        ];
    }

    /** Insights-only connection — organic publishing stays on LinkedInIntegration. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException(
            'LinkedIn Page Insights is a read-only analytics connection. Use the LinkedIn connection to publish.'
        );
    }

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            return $integration;
        }

        $resp = Http::asForm()->post(self::TOKEN_URL, [
            'grant_type'    => 'refresh_token',
            'refresh_token' => $integration->refresh_token,
            'client_id'     => config('services.linkedin_page.client_id'),
            'client_secret' => config('services.linkedin_page.client_secret'),
        ])->throw()->json();

        $integration->access_token  = $resp['access_token'] ?? $integration->access_token;
        $integration->refresh_token = $resp['refresh_token'] ?? $integration->refresh_token;
        if (isset($resp['expires_in'])) {
            $integration->token_expiration = now()->addSeconds($resp['expires_in']);
        }
        $integration->save();

        return $integration;
    }

    /* ------------------------------------------------------------------ */
    /* Page Insights */
    /* ------------------------------------------------------------------ */

    public function supportsPageInsights(): bool
    {
        return true;
    }

    public function pageInsightsRequirement(): ?string
    {
        return null;
    }

    public function fetchPageInsights(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        $orgId = $this->selectedPageId($integration);
        $token = $integration->access_token;

        if (! $orgId || ! $token) {
            return null;
        }

        $urn   = "urn:li:organization:{$orgId}";
        $range = $this->timeRange($from, $to);

        $responses = Http::pool(fn ($pool) => [
            // Absolute follower count — the statistics endpoints only report gains.
            // The enum is SCREAMING_SNAKE in this API version; the camelCase form
            // documented elsewhere is rejected as an invalid enum value.
            $pool->as('followers')->withToken($token)->withHeaders($this->headers())
                ->get(self::REST_BASE."/networkSizes/{$urn}", ['edgeType' => 'COMPANY_FOLLOWED_BY_MEMBER']),

            // Impressions, unique impressions (real reach), clicks and reactions,
            // broken down by day so the trend chart has a series.
            $pool->as('shares')->withToken($token)->withHeaders($this->headers())
                ->get(self::REST_BASE.'/organizationalEntityShareStatistics', [
                    'q'                    => 'organizationalEntity',
                    'organizationalEntity' => $urn,
                ] + $range),

            // Page (profile) views, day by day.
            $pool->as('page')->withToken($token)->withHeaders($this->headers())
                ->get(self::REST_BASE.'/organizationPageStatistics', [
                    'q'            => 'organization',
                    'organization' => $urn,
                ] + $range),

            // Same endpoint, time-bound: returns followerGains instead of
            // demographics. Two calls because LinkedIn will not serve both shapes
            // at once — with a time range the demographic buckets are omitted.
            $pool->as('gains')->withToken($token)->withHeaders($this->headers())
                ->get(self::REST_BASE.'/organizationalEntityFollowerStatistics', [
                    'q'                    => 'organizationalEntity',
                    'organizationalEntity' => $urn,
                ] + $range),
        ]);

        // LinkedIn throttles PER ENDPOINT, so one capped resource does not mean
        // the rest are unavailable — followers, page views and demographics live
        // on different endpoints with their own budgets. Only an auth failure is
        // fatal (nothing will work); a throttle degrades to whatever did answer.
        $sharesResponse = $responses['shares'] ?? null;
        $sharesFailure  = $sharesResponse instanceof \Illuminate\Http\Client\Response
            ? InsightsUnavailable::fromResponse($sharesResponse, 'LinkedIn')
            : null;

        if ($sharesFailure?->reason === InsightsUnavailable::AUTH) {
            throw $sharesFailure;
        }

        $shares = $this->payload($responses, 'shares');
        $page   = $this->payload($responses, 'page');

        if ($shares === null && $page === null) {
            return null;
        }

        $daily      = [];
        $totals     = ['impressions' => 0, 'reach' => 0, 'engagement' => 0, 'profile_views' => 0];
        $components = ['likes' => 0, 'comments' => 0, 'shares' => 0, 'clicks' => 0];

        // Page views are a separate report, so they are keyed by day and joined on.
        $viewsByDay = [];
        foreach (($page['elements'] ?? []) as $element) {
            $day = $this->dayOf($element);
            if ($day === null) {
                continue;
            }
            $views = (int) data_get($element, 'totalPageStatistics.views.allPageViews.pageViews', 0);
            $viewsByDay[$day] = $views;
            $totals['profile_views'] += $views;
        }

        foreach (($shares['elements'] ?? []) as $element) {
            $day = $this->dayOf($element);
            if ($day === null) {
                continue;
            }

            $stats  = $element['totalShareStatistics'] ?? [];
            $likes  = (int) ($stats['likeCount'] ?? 0);
            $cmts   = (int) ($stats['commentCount'] ?? 0);
            $shrs   = (int) ($stats['shareCount'] ?? 0);
            $clicks = (int) ($stats['clickCount'] ?? 0);

            $impressions = (int) ($stats['impressionCount'] ?? 0);
            $unique      = (int) ($stats['uniqueImpressionsCount'] ?? 0);
            $engagement  = $likes + $cmts + $shrs + $clicks;

            $totals['impressions'] += $impressions;
            $totals['reach']       += $unique;
            $totals['engagement']  += $engagement;

            $components['likes']    += $likes;
            $components['comments'] += $cmts;
            $components['shares']   += $shrs;
            $components['clicks']   += $clicks;

            $daily[] = [
                'date'          => $day,
                'followers'     => 0,
                'reach'         => $unique,
                'impressions'   => $impressions,
                'engagement'    => $engagement,
                'profile_views' => $viewsByDay[$day] ?? 0,
            ];
        }

        usort($daily, fn ($a, $b) => strcmp($a['date'], $b['date']));

        $followers = (int) data_get($this->payload($responses, 'followers'), 'firstDegreeSize', 0);

        // Omitting a key (rather than sending 0) lets the service fall back to
        // the stored snapshot for that metric — a throttled endpoint should not
        // make a real number read as zero.
        $reported = ['followers' => $followers, 'profile_views' => $totals['profile_views']];

        if ($shares !== null) {
            $reported += [
                'reach'       => $totals['reach'],
                'impressions' => $totals['impressions'],
                'engagement'  => $totals['engagement'],
            ];
        }

        return [
            'totals'      => $reported,
            'unavailable' => $sharesFailure === null ? null : [
                'reason'   => $sharesFailure->reason,
                'message'  => $sharesFailure->getMessage(),
                'retry_at' => $sharesFailure->retryAt?->toIso8601String(),
            ],
            'daily' => $daily,
            'note'  => null,
            'extra' => $this->extras($components, $totals, $shares, $page, $this->payload($responses, 'gains')),
            'partial' => $shares === null,
            'breakdowns' => array_values(array_filter(array_merge(
                $this->breakdowns(
                    $this->cachedDemographics($integration, 'followers', '/organizationalEntityFollowerStatistics', [
                        'q' => 'organizationalEntity', 'organizationalEntity' => $urn,
                    ], $token),
                    $this->cachedDemographics($integration, 'pageviews', '/organizationPageStatistics', [
                        'q' => 'organization', 'organization' => $urn,
                    ], $token),
                    $token,
                ),
                // Per-post statistics come from the same capped endpoint, so
                // there is nothing to fetch while it is throttled.
                [$shares === null ? null : $this->topPosts($urn, $token)],
            ))),
        ];
    }

    /**
     * Window aggregates beyond the five shared KPIs.
     *
     * @param  array<string,int>         $components
     * @param  array<string,int>         $totals
     * @param  array<string,mixed>|null  $shares
     * @param  array<string,mixed>|null  $page
     * @param  array<string,mixed>|null  $gains
     * @return array<int, array<string,mixed>>
     */
    private function extras(array $components, array $totals, ?array $shares, ?array $page, ?array $gains): array
    {
        // LinkedIn publishes its own engagement rate; prefer it over a locally
        // derived one so the number matches what the Page owner sees in
        // LinkedIn's own analytics. Fall back to computing it if absent.
        $officialRate = null;
        foreach (($shares['elements'] ?? []) as $element) {
            $rate = data_get($element, 'totalShareStatistics.engagement');
            if (is_numeric($rate)) {
                $officialRate = ($officialRate ?? 0) + (float) $rate;
            }
        }
        $elementCount = count($shares['elements'] ?? []);
        $engagementRate = $officialRate !== null && $elementCount > 0
            ? round($officialRate / $elementCount * 100, 2)
            : ($totals['impressions'] > 0 ? round($totals['engagement'] / $totals['impressions'] * 100, 2) : 0);

        $organicGain = 0;
        $paidGain    = 0;
        foreach (($gains['elements'] ?? []) as $element) {
            $organicGain += (int) data_get($element, 'followerGains.organicFollowerGain', 0);
            $paidGain    += (int) data_get($element, 'followerGains.paidFollowerGain', 0);
        }

        $views = $this->totalViews($page);

        return [
            ['key' => 'likes',    'label' => 'Reactions', 'value' => $components['likes'],    'format' => 'number'],
            ['key' => 'comments', 'label' => 'Comments',  'value' => $components['comments'], 'format' => 'number'],
            ['key' => 'shares',   'label' => 'Reposts',   'value' => $components['shares'],   'format' => 'number'],
            ['key' => 'clicks',   'label' => 'Clicks',    'value' => $components['clicks'],   'format' => 'number'],
            ['key' => 'ctr', 'label' => 'Click rate', 'format' => 'percent',
             'value' => $totals['impressions'] > 0 ? round($components['clicks'] / $totals['impressions'] * 100, 2) : 0],
            ['key' => 'engagement_rate', 'label' => 'Engagement rate', 'format' => 'percent', 'value' => $engagementRate],
            ['key' => 'organic_followers', 'label' => 'New followers (organic)', 'value' => $organicGain, 'format' => 'number'],
            ['key' => 'paid_followers',    'label' => 'New followers (paid)',    'value' => $paidGain,    'format' => 'number'],
            ['key' => 'desktop_views', 'label' => 'Desktop page views', 'value' => $views['allDesktopPageViews'] ?? 0, 'format' => 'number'],
            ['key' => 'mobile_views',  'label' => 'Mobile page views',  'value' => $views['allMobilePageViews'] ?? 0,  'format' => 'number'],
        ];
    }

    /**
     * The flat `metric => pageViews` map from a page-statistics payload.
     *
     * @param  array<string,mixed>|null  $page
     * @return array<string,int>
     */
    private function totalViews(?array $page): array
    {
        $views = [];

        foreach (($page['elements'] ?? []) as $element) {
            foreach ((array) data_get($element, 'totalPageStatistics.views', []) as $metric => $node) {
                $views[$metric] = ($views[$metric] ?? 0) + (int) data_get($node, 'pageViews', 0);
            }
        }

        return $views;
    }

    /**
     * Follower demographics. LinkedIn returns these as URN-keyed counts, so the
     * ids are resolved to names in one batched call per dimension; anything that
     * fails to resolve falls back to its raw id rather than vanishing.
     *
     * @param  array<string,mixed>|null  $payload
     * @return array<int, array<string,mixed>>
     */
    private function breakdowns(?array $followerPayload, ?array $pagePayload, string $token): array
    {
        $followers = $followerPayload['elements'][0] ?? [];
        $pages     = $pagePayload['elements'][0] ?? [];

        // [payload, field, card label, key holding the URN/enum in each entry,
        //  lookup type or null for plain enums, value path within the entry].
        //
        // Verified against the live API — note the key names differ between the
        // two reports: country is "geo" in both, but industry is "industry" for
        // followers and "industryV2" for page views.
        $FOLLOWER_COUNT = 'followerCounts';
        $PAGE_VIEWS     = 'pageStatistics.views.allPageViews.pageViews';

        $specs = [
            [$followers, 'followerCountsByGeoCountry',      'Followers by country',      'geo',             'geo',       $FOLLOWER_COUNT],
            [$followers, 'followerCountsByGeo',             'Followers by region',       'geo',             'geo',       $FOLLOWER_COUNT],
            [$followers, 'followerCountsByIndustry',        'Followers by industry',     'industry',        'industry',  $FOLLOWER_COUNT],
            [$followers, 'followerCountsBySeniority',       'Followers by seniority',    'seniority',       'seniority', $FOLLOWER_COUNT],
            [$followers, 'followerCountsByFunction',        'Followers by function',     'function',        'function',  $FOLLOWER_COUNT],
            [$followers, 'followerCountsByStaffCountRange', 'Followers by company size', 'staffCountRange', null,        $FOLLOWER_COUNT],
            [$followers, 'followerCountsByAssociationType', 'Followers by relationship', 'associationType', null,        $FOLLOWER_COUNT],

            [$pages, 'pageStatisticsByGeoCountry',      'Page views by country',      'geo',             'geo',       $PAGE_VIEWS],
            [$pages, 'pageStatisticsByGeo',             'Page views by region',       'geo',             'geo',       $PAGE_VIEWS],
            [$pages, 'pageStatisticsByIndustryV2',      'Page views by industry',     'industryV2',      'industry',  $PAGE_VIEWS],
            [$pages, 'pageStatisticsBySeniority',       'Page views by seniority',    'seniority',       'seniority', $PAGE_VIEWS],
            [$pages, 'pageStatisticsByFunction',        'Page views by function',     'function',        'function',  $PAGE_VIEWS],
            [$pages, 'pageStatisticsByStaffCountRange', 'Page views by company size', 'staffCountRange', null,        $PAGE_VIEWS],

            // Targeted (audience-restricted) content. Returns an empty array on
            // Pages that never publish targeted posts, in which case the card is
            // simply skipped — the URN key is the targeting facet itself.
            [$pages, 'pageStatisticsByTargetedContent', 'Page views by targeted content', 'targetedContent', null, $PAGE_VIEWS],
        ];

        // Build every card first, then resolve URNs in one batch per lookup
        // type. Follower and page-view cards share the same geo/industry ids, so
        // resolving per card would repeat identical requests against endpoints
        // LinkedIn caps daily.
        $pending = [];
        $ids     = [];

        foreach ($specs as [$source, $field, $label, $urnKey, $lookup, $valuePath]) {
            $rows = $this->dimensionRows($source[$field] ?? null, $urnKey, $valuePath);
            if ($rows === []) {
                continue;
            }

            if ($lookup === null) {
                $rows = array_map(fn ($r) => ['label' => $this->humanizeEnum($r['label']), 'value' => $r['value']], $rows);
            } else {
                foreach ($rows as $row) {
                    $ids[$lookup][] = $this->urnTail($row['label']);
                }
            }

            $pending[] = ['key' => $field, 'label' => $label, 'type' => 'bar', 'rows' => $rows, 'lookup' => $lookup];
        }

        $names = [];
        foreach ($ids as $type => $typeIds) {
            $names[$type] = $this->lookupNames($type, array_unique($typeIds), $token);
        }

        $breakdowns = [];
        foreach ($pending as $card) {
            $lookup = $card['lookup'];
            unset($card['lookup']);

            if ($lookup !== null) {
                $card['rows'] = array_map(function (array $row) use ($names, $lookup) {
                    $id = $this->urnTail($row['label']);

                    return ['label' => $names[$lookup][$id] ?? $id, 'value' => $row['value']];
                }, $card['rows']);
            }

            $breakdowns[] = $card;
        }

        // Which parts of the Page people actually land on, and on what device.
        foreach ($this->viewBreakdowns($pagePayload) as $card) {
            $breakdowns[] = $card;
        }

        return $breakdowns;
    }

    /** How many recent posts to pull stats for before ranking. */
    private const TOP_POST_POOL = 25;
    private const TOP_POST_SHOW = 10;

    /**
     * Best-performing recent posts.
     *
     * Two quirks drive the shape of this: posts come back as a MIX of
     * urn:li:share: and urn:li:ugcPost: URNs, and the statistics endpoint takes
     * them under different parameter names — so the pool is split and fetched
     * as two requests. Per-post figures are lifetime, not windowed; LinkedIn
     * offers no time-bounded per-post report.
     *
     * @return array<string,mixed>|null
     */
    private function topPosts(string $orgUrn, string $token): ?array
    {
        $posts = Http::withToken($token)->withHeaders($this->headers())
            ->get(self::REST_BASE.'/posts', [
                'q'      => 'author',
                'author' => $orgUrn,
                'count'  => self::TOP_POST_POOL,
                'sortBy' => 'LAST_MODIFIED',
            ]);

        if ($posts->failed()) {
            return null;
        }

        $text = [];
        $shares = [];
        $ugc    = [];

        foreach (($posts->json('elements') ?? []) as $post) {
            $id = $post['id'] ?? null;
            if (! is_string($id)) {
                continue;
            }

            $text[$id] = trim((string) ($post['commentary'] ?? '')) ?: '(no text)';
            str_contains($id, ':ugcPost:') ? $ugc[] = $id : $shares[] = $id;
        }

        if ($shares === [] && $ugc === []) {
            return null;
        }

        // Repeated params again — the List(...) form is rejected here too.
        $statsFor = function (array $urns, string $param) use ($orgUrn, $token): array {
            if ($urns === []) {
                return [];
            }

            $query = 'q=organizationalEntity&organizationalEntity='.rawurlencode($orgUrn)
                .implode('', array_map(fn (string $u) => '&'.$param.'='.rawurlencode($u), $urns));

            $resp = Http::withToken($token)->withHeaders($this->headers())
                ->get(self::REST_BASE.'/organizationalEntityShareStatistics?'.$query);

            return $resp->successful() ? ($resp->json('elements') ?? []) : [];
        };

        $elements = array_merge($statsFor($shares, 'shares'), $statsFor($ugc, 'ugcPosts'));

        $records = [];
        foreach ($elements as $element) {
            $urn   = $element['share'] ?? $element['ugcPost'] ?? null;
            $stats = $element['totalShareStatistics'] ?? [];

            if (! is_string($urn)) {
                continue;
            }

            $records[] = [
                $this->excerpt($text[$urn] ?? '(unknown post)'),
                (int) ($stats['impressionCount'] ?? 0),
                (int) ($stats['uniqueImpressionsCount'] ?? 0),
                (int) ($stats['clickCount'] ?? 0),
                (int) ($stats['likeCount'] ?? 0),
                (int) ($stats['commentCount'] ?? 0),
                (int) ($stats['shareCount'] ?? 0),
            ];
        }

        if ($records === []) {
            return null;
        }

        usort($records, fn ($a, $b) => $b[1] <=> $a[1]);

        return [
            'key'     => 'top_posts',
            'label'   => 'Top posts (lifetime)',
            'type'    => 'table',
            'columns' => ['Post', 'Impressions', 'Reach', 'Clicks', 'Reactions', 'Comments', 'Reposts'],
            'records' => array_slice($records, 0, self::TOP_POST_SHOW),
        ];
    }

    /** First line of a post, trimmed to something a table cell can hold. */
    private function excerpt(string $text): string
    {
        $flat = trim(preg_replace('/\s+/u', ' ', $text) ?? $text);

        return mb_strlen($flat) > 80 ? mb_substr($flat, 0, 79).'…' : $flat;
    }

    /**
     * Turn one dimension array into sorted, top-10 rows.
     *
     * @param  mixed  $entries
     * @return array<int, array{label:string,value:int}>
     */
    private function dimensionRows($entries, string $urnKey, string $valuePath): array
    {
        if (! is_array($entries) || $entries === []) {
            return [];
        }

        $rows = [];

        foreach ($entries as $entry) {
            // Follower counts split organic/paid; page views are a single number.
            $value = $valuePath === 'followerCounts'
                ? (int) data_get($entry, 'followerCounts.organicFollowerCount', 0)
                  + (int) data_get($entry, 'followerCounts.paidFollowerCount', 0)
                : (int) data_get($entry, $valuePath, 0);

            $rows[] = ['label' => (string) ($entry[$urnKey] ?? 'Unknown'), 'value' => $value];
        }

        usort($rows, fn ($a, $b) => $b['value'] <=> $a['value']);

        return array_slice($rows, 0, 10);
    }

    /** Page views split by Page section and by device. */
    private const VIEW_SECTIONS = [
        'overviewPageViews' => 'Overview',
        'aboutPageViews'    => 'About',
        'careersPageViews'  => 'Careers',
        'jobsPageViews'     => 'Jobs',
        'peoplePageViews'   => 'People',
        'lifeAtPageViews'   => 'Life',
        'productsPageViews' => 'Products',
        'insightsPageViews' => 'Insights',
    ];

    /**
     * @param  array<string,mixed>|null  $page
     * @return array<int, array<string,mixed>>
     */
    private function viewBreakdowns(?array $page): array
    {
        $views = $this->totalViews($page);
        if ($views === []) {
            return [];
        }

        $cards = [];

        $sections = [];
        foreach (self::VIEW_SECTIONS as $metric => $label) {
            $sections[] = ['label' => $label, 'value' => $views[$metric] ?? 0];
        }

        if ($sections !== []) {
            usort($sections, fn ($a, $b) => $b['value'] <=> $a['value']);
            $cards[] = ['key' => 'page_sections', 'label' => 'Page views by section', 'type' => 'bar', 'rows' => $sections];
        }

        $devices = array_values(array_filter([
            ['label' => 'Mobile',  'value' => $views['allMobilePageViews'] ?? 0],
            ['label' => 'Desktop', 'value' => $views['allDesktopPageViews'] ?? 0],
        ], fn ($row) => $row['value'] > 0));

        if ($devices !== []) {
            $cards[] = ['key' => 'page_devices', 'label' => 'Page views by device', 'type' => 'bar', 'rows' => $devices];
        }

        // Section × device. LinkedIn exposes all 16 combinations; shown as one
        // table rather than 16 tiles, so the split stays readable.
        $records = [];
        foreach (self::VIEW_SECTIONS as $metric => $label) {
            $section = ucfirst($metric);
            $desktop = $views['desktop'.$section] ?? 0;
            $mobile  = $views['mobile'.$section] ?? 0;
            $total   = $views[$metric] ?? 0;

            $records[] = [$label, $desktop, $mobile, $total];
        }

        if ($records !== []) {
            usort($records, fn ($a, $b) => $b[3] <=> $a[3]);
            $cards[] = [
                'key'     => 'page_section_device',
                'label'   => 'Page views by section and device',
                'type'    => 'table',
                'columns' => ['Section', 'Desktop', 'Mobile', 'Total'],
                'records' => $records,
            ];
        }

        return $cards;
    }

    /**
     * Resolve LinkedIn reference URNs (geo, industry, seniority, function) to
     * display names, one batched request per type.
     *
     * These names never change, but LinkedIn caps the lookup endpoints on a
     * daily basis — so results are cached for a month and only unknown ids are
     * requested. Anything that cannot be resolved keeps its numeric id, which
     * is ugly but better than dropping the row.
     *
     * @param  array<int,string>  $ids
     * @return array<string,string>  id => name
     */
    private function lookupNames(string $type, array $ids, string $token): array
    {
        // Only geo and industries expose a batch collection. seniorities and
        // functions 404 with "No virtual resource found" on the ?ids= form and
        // must be fetched one URN at a time — verified against the live API.
        [$endpoint, $batch] = match ($type) {
            'geo'       => ['/geo', true],
            'industry'  => ['/industries', true],
            'seniority' => ['/seniorities', false],
            'function'  => ['/functions', false],
            default     => [null, false],
        };

        if ($endpoint === null || $ids === []) {
            return [];
        }

        $names   = [];
        $missing = [];

        foreach ($ids as $id) {
            $cached = Cache::get($this->labelCacheKey($type, $id));
            $cached === null ? $missing[] = $id : $names[$id] = $cached;
        }

        if ($missing === []) {
            return $names;
        }

        // Unresolved ids fall back to their raw number, so capping the per-call
        // work is safe: the remainder resolves on a later view and, once cached,
        // never costs another request.
        $missing = array_slice($missing, 0, self::MAX_LOOKUPS_PER_CALL);

        $entries = [];

        if ($batch) {
            // Repeated `ids` params — LinkedIn rejects both the documented
            // `ids=List(1,2)` form and Laravel's `ids[0]=1` array encoding, so
            // the query string is assembled by hand.
            $query = implode('&', array_map(fn (string $id) => 'ids='.$id, $missing));

            $resp = Http::withToken($token)->withHeaders($this->headers())
                ->get(self::REST_BASE.$endpoint.'?'.$query);

            $entries = $resp->successful() ? ($resp->json('results') ?? []) : [];
        } else {
            // One request per id, issued together rather than in series.
            $responses = Http::pool(fn ($pool) => array_map(
                fn (string $id) => $pool->as($id)->withToken($token)->withHeaders($this->headers())
                    ->get(self::REST_BASE.$endpoint.'/'.$id),
                $missing,
            ));

            foreach ($missing as $id) {
                $resp = $responses[$id] ?? null;
                if ($resp instanceof \Illuminate\Http\Client\Response && $resp->successful()) {
                    $entries[$id] = $resp->json() ?? [];
                }
            }
        }

        foreach ($entries as $id => $entry) {
            $name = data_get($entry, 'defaultLocalizedName.value')
                ?? data_get($entry, 'name.localized.en_US')
                ?? data_get($entry, 'localizedName');

            if ($name === null) {
                continue;
            }

            $names[(string) $id] = $name;
            Cache::put($this->labelCacheKey($type, (string) $id), $name, self::LABEL_CACHE_TTL);
        }

        return $names;
    }

    /** Reference names don't change; a month keeps the lookups effectively free. */
    private const LABEL_CACHE_TTL = 60 * 60 * 24 * 30;

    /**
     * Ceiling on reference lookups per fetch. Seniority and function have no
     * batch endpoint, so an uncapped first run would fire ~20 requests at
     * endpoints LinkedIn throttles daily.
     */
    private const MAX_LOOKUPS_PER_CALL = 12;

    /**
     * Demographic reports are metered by a DIFFERENTIAL PRIVACY BUDGET, not just
     * a rate limit. Exhausting it returns:
     *
     *   429 TABLE_MAX_PRIVACY_COST_EXCEEDED
     *   "Privacy budget exhausted, retry after refresh window"
     *   errorDetails.nextRefreshTimeMillis → often 7+ hours out
     *
     * Polling these on every panel refresh burns the budget within minutes and
     * the demographic cards then disappear for hours. So the payloads are cached
     * for six hours and re-used; the KPI and trend numbers stay live because
     * they come from different, non-privacy-metered endpoints.
     */
    private const DEMOGRAPHIC_CACHE_TTL = 60 * 60 * 6;

    /**
     * A demographic report, served from cache when possible.
     *
     * On a privacy-budget rejection the last good payload is kept rather than
     * dropped, so the cards persist through the refresh window instead of
     * blinking out.
     *
     * @param  array<string,string>  $query
     * @return array<string,mixed>|null
     */
    private function cachedDemographics(Integration $integration, string $kind, string $endpoint, array $query, string $token): ?array
    {
        $key = "linkedin:demographics:{$kind}:{$integration->id}";

        $cached = Cache::get($key);
        if (is_array($cached)) {
            return $cached;
        }

        // While the privacy budget is spent, LinkedIn tells us exactly when it
        // refreshes. Retrying before then only burns quota for a guaranteed 429.
        if (Cache::get($key.':blocked')) {
            return Cache::get($key.':last');
        }

        $resp = Http::withToken($token)->withHeaders($this->headers())
            ->get(self::REST_BASE.$endpoint, $query);

        if ($resp->failed()) {
            $nextRefresh = (int) $resp->json('errorDetails.nextRefreshTimeMillis', 0);
            if ($nextRefresh > 0) {
                $seconds = max(60, (int) ($nextRefresh / 1000) - time());
                Cache::put($key.':blocked', true, $seconds);
            }

            // Keep whatever we last had (possibly nothing) — a privacy-budget
            // rejection is temporary and must not clear good data.
            return Cache::get($key.':last');
        }

        $payload = $resp->json() ?? [];
        Cache::put($key, $payload, self::DEMOGRAPHIC_CACHE_TTL);
        Cache::put($key.':last', $payload, self::LABEL_CACHE_TTL);

        return $payload;
    }

    private function labelCacheKey(string $type, string $id): string
    {
        return "linkedin:label:{$type}:{$id}";
    }

    private function urnTail(string $urn): string
    {
        return preg_match('/(\d+)$/', $urn, $m) ? $m[1] : $urn;
    }

    /** SIZE_2_TO_10 → "2 to 10", ENTRY → "Entry". */
    private function humanizeEnum(string $value): string
    {
        $clean = preg_replace('/^SIZE_/', '', $value) ?? $value;

        return ucfirst(strtolower(str_replace('_', ' ', $clean)));
    }

    /* ------------------------------------------------------------------ */
    /* Helpers */
    /* ------------------------------------------------------------------ */

    /**
     * Company Pages this member administers, via the ACL endpoint — the only
     * source of truth for which organizations the token can actually read.
     *
     * @return array<int, array<string,mixed>>
     */
    private function discoverPages(string $token): array
    {
        $acls = Http::withToken($token)->withHeaders($this->headers())
            ->get(self::REST_BASE.'/organizationAcls', [
                'q'     => 'roleAssignee',
                'role'  => 'ADMINISTRATOR',
                'state' => 'APPROVED',
            ]);

        if ($acls->failed()) {
            return [];
        }

        $pages = [];

        foreach (($acls->json('elements') ?? []) as $element) {
            $urn = $element['organization'] ?? null;
            if (! is_string($urn)) {
                continue;
            }

            $id      = $this->urnTail($urn);
            $details = Http::withToken($token)->withHeaders($this->headers())
                ->get(self::REST_BASE."/organizations/{$id}");

            $pages[] = [
                'id'          => $id,
                'name'        => $details->successful()
                    ? ($details->json('localizedName') ?? "Organization {$id}")
                    : "Organization {$id}",
                'vanity_name' => $details->successful() ? $details->json('vanityName') : null,
                'logo'        => null,
            ];
        }

        return $pages;
    }

    private function selectedPageId(Integration $integration): ?string
    {
        $settings = $integration->additional_settings ?? [];

        return $settings['selected_page_id'] ?? $integration->provider_identifier ?: null;
    }

    /**
     * NOTE: no X-Restli-Protocol-Version header.
     *
     * Sending `2.0.0` makes this API version reject the flattened
     * `timeIntervals.*` parameters below with a param-validation error, while
     * the 2.0 parenthesised form `(timeRange:(start:..),..)` is rejected too —
     * verified against the live API. Omitting the header is what actually works.
     *
     * @return array<string,string>
     */
    private function headers(): array
    {
        return [
            'LinkedIn-Version' => (string) config('services.linkedin_page.api_version', '202606'),
        ];
    }

    /**
     * Day-granularity time range, as flattened query params.
     *
     * Bounds are snapped to UTC midnight because LinkedIn buckets by whole
     * days and rejects ranges that start mid-day.
     *
     * @return array<string,string|int>
     */
    private function timeRange(\DateTimeInterface $from, \DateTimeInterface $to): array
    {
        $utc   = new \DateTimeZone('UTC');
        $start = (new \DateTimeImmutable('@'.$from->getTimestamp()))->setTimezone($utc)->setTime(0, 0);
        $end   = (new \DateTimeImmutable('@'.$to->getTimestamp()))->setTimezone($utc)->setTime(0, 0);

        return [
            'timeIntervals.timeGranularityType' => 'DAY',
            'timeIntervals.timeRange.start'     => $start->getTimestamp() * 1000,
            'timeIntervals.timeRange.end'       => $end->getTimestamp() * 1000,
        ];
    }

    /**
     * @param  array<string,mixed>  $responses
     * @return array<string,mixed>|null
     */
    private function payload(array $responses, string $key): ?array
    {
        $resp = $responses[$key] ?? null;

        return $resp instanceof \Illuminate\Http\Client\Response && $resp->successful()
            ? ($resp->json() ?? [])
            : null;
    }

    /** LinkedIn nests the day differently per report; both shapes are handled. */
    private function dayOf(array $element): ?string
    {
        $start = data_get($element, 'timeRange.start')
            ?? data_get($element, 'timeInterval.timeRange.start');

        return is_numeric($start)
            ? date('Y-m-d', (int) ($start / 1000))
            : null;
    }
}
