<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Integrations\Support\InstagramUnifiedLogin;
use App\Integrations\Support\MetaLoginDialog;
use App\Integrations\Support\PageInsightSeries;
use App\Models\Integration;
use App\Models\Post;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Instagram publishing via the "Instagram API with Instagram Login" flow
 * (Meta's 2024+ standard, replacing the legacy Facebook-OAuth + Pages path).
 *
 * Docs: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
 *
 * Flow:
 *   1. Send user to https://www.instagram.com/oauth/authorize
 *      with scopes instagram_business_basic + instagram_business_content_publish.
 *   2. Exchange the returned code for a short-lived token (1 hour) at api.instagram.com.
 *   3. Exchange that for a long-lived token (60 days) at graph.instagram.com.
 *   4. Fetch the IG Business/Creator user info at graph.instagram.com/me.
 *   5. publish(): create a media container, poll until FINISHED (videos), then publish.
 *
 * No Facebook Page is required — the IG account authorises directly.
 * Carousel posts (2-10 mixed items) are supported via child containers.
 */
class InstagramIntegration extends AbstractIntegration
{
    use InstagramUnifiedLogin;

    private const AUTH_URL = 'https://www.instagram.com/oauth/authorize';

    private const TOKEN_URL = 'https://api.instagram.com/oauth/access_token';

    private const GRAPH_ROOT = 'https://graph.instagram.com';

    private const GRAPH_BASE = 'https://graph.instagram.com/v22.0';

    private const MAX_CAROUSEL = 10;

    private const VIDEO_POLL_INTERVAL_SECONDS = 3;

    private const VIDEO_POLL_MAX_ATTEMPTS = 40; // ~2 minutes

    private const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v'];

    public function identifier(): string
    {
        return 'instagram';
    }

    public function name(): string
    {
        return 'Instagram';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/instagram';
    }

    /* ------------------------------------------------------------------ */
    /* OAuth */
    /* ------------------------------------------------------------------ */

    /**
     * Unified Login with a system-user configuration: always offer the
     * Instagram login option next to Facebook (INSTAGRAM_PROMPT_LOGIN).
     *
     * @return array<string,string>
     */
    protected function unifiedDialogExtras(): array
    {
        return config('services.instagram.prompt_login') ? ['prompt' => 'login'] : [];
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('instagram_oauth_state', $state);

        if ($this->unified()) {
            return 'https://www.facebook.com/'.$this->graphVersion().'/dialog/oauth?'.MetaLoginDialog::query(
                $this->clientId(),
                $this->callbackUrl(),
                $state,
                $this->unifiedScopes(),
                $this->unifiedConfigId(),
                $this->unifiedDialogExtras(),
            );
        }

        return self::AUTH_URL.'?'.http_build_query([
            'client_id' => $this->clientId(),
            'redirect_uri' => $this->callbackUrl(),
            'scope' => 'instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights',
            'state' => $state,
            'response_type' => 'code',
        ]);
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('instagram_oauth_state');
        if (! $expected || ! isset($params['state']) || ! hash_equals($expected, (string) $params['state'])) {
            throw new RuntimeException('Invalid OAuth state. Please try connecting again.');
        }
        if (empty($params['code'])) {
            throw new RuntimeException('Missing authorization code from Instagram.');
        }

        if ($this->unified()) {
            return $this->handleUnifiedCallback((string) $params['code']);
        }

        // Instagram appends '#_' to its return code; strip before exchanging.
        $code = rtrim((string) $params['code'], '#_');

        // 1. Exchange code → short-lived token (~1 hour) + user_id.
        $short = Http::asForm()->post(self::TOKEN_URL, [
            'client_id' => $this->clientId(),
            'client_secret' => $this->clientSecret(),
            'grant_type' => 'authorization_code',
            'redirect_uri' => $this->callbackUrl(),
            'code' => $code,
        ])->throw()->json();

        $shortToken = $short['access_token'] ?? null;
        $userId = (string) ($short['user_id'] ?? '');
        if (! $shortToken || ! $userId) {
            throw new RuntimeException('Instagram did not return a valid access token.');
        }

        // 2. Exchange for long-lived token (~60 days).
        $long = Http::get(self::GRAPH_ROOT.'/access_token', [
            'grant_type' => 'ig_exchange_token',
            'client_secret' => $this->clientSecret(),
            'access_token' => $shortToken,
        ])->throw()->json();

        $longToken = $long['access_token'] ?? $shortToken;
        $expiresAt = isset($long['expires_in'])
            ? now()->addSeconds((int) $long['expires_in'])
            : now()->addDays(60);

        // 3. Fetch user info.
        $user = Http::get($this->graphBase().'/me', [
            'fields' => 'id,username,name,account_type,profile_picture_url',
            'access_token' => $longToken,
        ])->throw()->json();

        return [
            'name' => $user['name'] ?? $user['username'] ?? ($user['id'] ?? $userId),
            'username' => $user['username'] ?? ($user['id'] ?? $userId),
            'profile_picture' => $user['profile_picture_url'] ?? null,
            'provider_identifier' => (string) ($user['id'] ?? $userId),
            'access_token' => $longToken,
            'token_expiration' => $expiresAt->toDateTimeString(),
            'additional_settings' => [
                'account_type' => $user['account_type'] ?? null,
            ],
        ];
    }

    /* ------------------------------------------------------------------ */
    /* Token refresh */
    /* ------------------------------------------------------------------ */

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->access_token) {
            return $integration;
        }

        // Decided by how THIS connection was made, not the current config, so a
        // connection keeps refreshing the right way if the config changes.
        if (data_get($integration->additional_settings, 'login') === 'facebook') {
            return $this->refreshUnifiedToken($integration);
        }

        $resp = Http::get(self::GRAPH_ROOT.'/refresh_access_token', [
            'grant_type' => 'ig_refresh_token',
            'access_token' => $integration->access_token,
        ])->throw()->json();

        $newToken = $resp['access_token'] ?? $integration->access_token;
        $expiresAt = isset($resp['expires_in'])
            ? now()->addSeconds((int) $resp['expires_in'])
            : now()->addDays(60);

        $integration->update([
            'access_token' => $newToken,
            'token_expiration' => $expiresAt,
        ]);

        return $integration->fresh();
    }

    /* ------------------------------------------------------------------ */
    /* Publish */
    /* ------------------------------------------------------------------ */

    public function publish(Integration $integration, array $postData): array
    {
        $userId = $integration->provider_identifier;
        $token = $integration->access_token;
        if (! $token) {
            throw new RuntimeException('Instagram integration has no access token. Reconnect the account.');
        }

        $caption = (string) ($postData['content'] ?? '');
        $items = $this->normalizeMedia($postData);

        if (empty($items)) {
            throw new RuntimeException('Instagram requires at least one image or video to publish.');
        }

        // Single media (image or video/reel).
        if (count($items) === 1) {
            $containerId = $this->createMediaContainer($userId, $token, $items[0], $caption, isCarouselChild: false);
            $this->waitForContainerReady($containerId, $token);
            $publishId = $this->publishContainer($userId, $token, $containerId);

            return $this->buildResult($publishId, $token);
        }

        // Carousel (2-10 mixed images/videos).
        if (count($items) > self::MAX_CAROUSEL) {
            throw new RuntimeException('Instagram carousels support a maximum of '.self::MAX_CAROUSEL.' items.');
        }

        $childIds = [];
        foreach ($items as $item) {
            $childIds[] = $this->createMediaContainer($userId, $token, $item, caption: '', isCarouselChild: true);
        }
        foreach ($childIds as $childId) {
            $this->waitForContainerReady($childId, $token);
        }

        $carouselContainerId = Http::post($this->graphBase()."/{$userId}/media", [
            'media_type' => 'CAROUSEL',
            'children' => implode(',', $childIds),
            'caption' => $caption,
            'access_token' => $token,
        ])->throw()->json()['id'] ?? null;

        if (! $carouselContainerId) {
            throw new RuntimeException('Instagram did not return a carousel container id.');
        }
        $this->waitForContainerReady($carouselContainerId, $token);

        $publishId = $this->publishContainer($userId, $token, $carouselContainerId);

        return $this->buildResult($publishId, $token);
    }

    public function fetchInsights(Integration $integration, Post $post): ?array
    {
        if (! $post->release_id || ! $integration->access_token) {
            return null;
        }

        $token = $integration->access_token;
        $fields = Http::get($this->graphBase()."/{$post->release_id}", [
            'fields' => 'like_count,comments_count',
            'access_token' => $token,
        ]);

        $views = $this->fetchInsightMetric($post->release_id, $token, 'views');
        $reach = $this->fetchInsightMetric($post->release_id, $token, 'reach');
        $shares = $this->fetchInsightMetric($post->release_id, $token, 'shares');

        if ($fields->failed() && $views === null && $reach === null && $shares === null) {
            return null;
        }

        $fieldData = $fields->successful() ? $fields->json() : [];

        return [
            'reach' => $reach ?? 0,
            'impressions' => $views ?? 0,
            'likes' => (int) ($fieldData['like_count'] ?? 0),
            'comments' => (int) ($fieldData['comments_count'] ?? 0),
            'shares' => $shares ?? 0,
            'clicks' => 0,
        ];
    }

    public function supportsPageInsights(): bool
    {
        return true; // instagram_business_manage_insights is already requested at connect time
    }

    public function pageInsightsRequirement(): ?string
    {
        return null;
    }

    public function fetchPageInsights(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        $token = $integration->access_token;
        if (! $token) {
            return null;
        }

        // The account's own id, not /me: on graph.facebook.com (Unified login)
        // /me is the Facebook user or Page, not the Instagram account.
        $igId = (string) $integration->provider_identifier;

        // Instagram Insights API uses UTC-7 (Pacific Time) for day boundaries, not UTC or server timezone.
        // Recalculate date ranges in Pacific Time to match Instagram's bucketing.
        $pacific = 'America/Los_Angeles';
        $daysDiff = $from->diff($to)->days;
        
        if ($daysDiff === 6) {
            // 7-day period in Pacific Time
            $from = \Illuminate\Support\Carbon::now($pacific)->subDays(6)->startOfDay();
            $to = \Illuminate\Support\Carbon::now($pacific)->tomorrow()->startOfDay();
        } elseif ($daysDiff === 29) {
            // 30-day period in Pacific Time
            $from = \Illuminate\Support\Carbon::now($pacific)->subDays(29)->startOfDay();
            $to = \Illuminate\Support\Carbon::now($pacific)->tomorrow()->startOfDay();
        } elseif ($daysDiff === 89) {
            // 90-day period in Pacific Time
            $from = \Illuminate\Support\Carbon::now($pacific)->subDays(89)->startOfDay();
            $to = \Illuminate\Support\Carbon::now($pacific)->tomorrow()->startOfDay();
        }

        $profile = Http::get($this->graphBase()."/{$igId}", [
            'fields'       => 'followers_count',
            'access_token' => $token,
        ]);

        // Only `reach` carries a usable day-by-day breakdown — the rest return
        // a flat zero per day and must be read as aggregates (below).
        // These only report as a day series — asking for them as total_value
        // returns null. Folded into the same request as reach so the extra
        // metrics cost no additional round trip.
        // graph.facebook.com (Unified login) is stricter than graph.instagram.com:
        // replies, profile_links_taps and content_views are only served as
        // window totals there, and online_followers only with period=lifetime.
        // Asking for them as a day series fails the whole request — reach chart
        // included — so that host gets them through the totals call instead.
        $viaFacebook = data_get($integration->additional_settings, 'login') === 'facebook';
        $dailyMetrics = $viaFacebook ? ['follower_count'] : array_values(self::DAILY_METRICS);

        $daily = Http::get($this->graphBase()."/{$igId}/insights", [
            'metric'       => 'reach,'.implode(',', $dailyMetrics),
            'period'       => 'day',
            'since'        => $from->getTimestamp(),
            'until'        => $to->getTimestamp(),
            'access_token' => $token,
        ]);

        // Window aggregates. These are NOT the sum of the daily series: Meta
        // dedupes people across the whole window here, so total_value reach is
        // the true unique figure while summing days double-counts returns.
        $totals = Http::get($this->graphBase()."/{$igId}/insights", [
            'metric'       => 'reach,views,profile_views,total_interactions,'
                              .'likes,comments,shares,saves,website_clicks,accounts_engaged'
                              .($viaFacebook ? ','.implode(',', array_values(self::FACEBOOK_HOST_TOTAL_METRICS)) : ''),
            'metric_type'  => 'total_value',
            'period'       => 'day',
            'since'        => $from->getTimestamp(),
            'until'        => $to->getTimestamp(),
            'access_token' => $token,
        ]);

        $this->guardInsightsResponse($profile, 'Instagram');
        $this->guardInsightsResponse($daily, 'Instagram');

        if ($profile->failed() && $daily->failed() && $totals->failed()) {
            return null;
        }

        $series = PageInsightSeries::fromMetaInsights(
            $daily->successful() ? ($daily->json('data') ?? []) : [],
            ['reach' => 'reach'],
        );

        $result       = $series->toArray((int) ($profile->json('followers_count') ?? 0));
        $totalsData   = $totals->successful() ? ($totals->json('data') ?? []) : [];
        $uniqueReach  = PageInsightSeries::metaTotalValue($totalsData, 'reach');

        // `views` is Instagram's impressions equivalent (content shown),
        // as distinct from reach (unique accounts).
        $result['totals']['impressions']   = PageInsightSeries::metaTotalValue($totalsData, 'views');
        $result['totals']['profile_views'] = PageInsightSeries::metaTotalValue($totalsData, 'profile_views');
        $result['totals']['engagement']    = PageInsightSeries::metaTotalValue($totalsData, 'total_interactions');

        if ($uniqueReach > 0) {
            $result['totals']['reach'] = $uniqueReach;
        }

        $result['extra'] = [];
        foreach (self::EXTRA_METRICS as $spec => $metric) {
            [$key, $label] = explode('|', $spec);
            $value = PageInsightSeries::metaTotalValue($totalsData, $metric);

            // Instagram returns -1 for a metric it declines to disclose (saves,
            // on smaller accounts). The tile is still shown — hiding an
            // available metric is worse than showing it as zero — floored so a
            // negative count never reaches the UI.
            $result['extra'][] = ['key' => $key, 'label' => $label, 'value' => max(0, $value), 'format' => 'number'];
        }

        // Day-series extras, summed across the window (or averaged where a sum
        // would be meaningless — "followers online" is a level, not a flow).
        $dailyData = $daily->successful() ? ($daily->json('data') ?? []) : [];

        foreach (self::DAILY_METRICS as $spec => $metric) {
            [$key, $label, $mode] = explode('|', $spec);
            $values = PageInsightSeries::metaDailyValues($dailyData, $metric);

            if ($values === []) {
                continue;
            }

            $result['extra'][] = [
                'key'    => $key,
                'label'  => $label,
                'value'  => $mode === 'avg'
                    ? (int) round(array_sum($values) / max(count($values), 1))
                    : array_sum($values),
                'format' => 'number',
            ];
        }

        if ($viaFacebook) {
            $served = array_column($totalsData, 'name');

            foreach (self::FACEBOOK_HOST_TOTAL_METRICS as $spec => $metric) {
                if (! in_array($metric, $served, true)) {
                    continue; // not served for this account (content_views often isn't)
                }
                [$key, $label] = explode('|', $spec);
                $result['extra'][] = ['key' => $key, 'label' => $label, 'value' => max(0, PageInsightSeries::metaTotalValue($totalsData, $metric)), 'format' => 'number'];
            }

            if (($online = $this->onlineFollowersAverage($igId, $token, $from, $to)) !== null) {
                $result['extra'][] = ['key' => 'online_followers', 'label' => 'Followers online', 'value' => $online, 'format' => 'number'];
            }
        }

        $result['breakdowns'] = $this->followerDemographics($token, $igId);

        [$moreExtras, $moreBreakdowns] = $this->accountBreakdowns($igId, $token, $from, $to);
        $result['extra'] = array_merge($result['extra'], $moreExtras);
        $result['breakdowns'] = array_merge($result['breakdowns'], $moreBreakdowns);

        return $result;
    }

    /** Day-series metrics that graph.facebook.com only serves as window totals. */
    private const FACEBOOK_HOST_TOTAL_METRICS = [
        'replies|Replies'             => 'replies',
        'link_taps|Link taps'         => 'profile_links_taps',
        'content_views|Content views' => 'content_views',
    ];

    /**
     * Followers online on graph.facebook.com: period=lifetime returns, per day,
     * an hour → count map. The tile shows the average daily peak.
     */
    private function onlineFollowersAverage(string $igId, string $token, \DateTimeInterface $from, \DateTimeInterface $to): ?int
    {
        $resp = Http::get($this->graphBase()."/{$igId}/insights", [
            'metric'       => 'online_followers',
            'period'       => 'lifetime',
            'since'        => $from->getTimestamp(),
            'until'        => $to->getTimestamp(),
            'access_token' => $token,
        ]);

        if ($resp->failed()) {
            return null;
        }

        $peaks = [];
        foreach ($resp->json('data.0.values') ?? [] as $day) {
            $hours = array_filter((array) ($day['value'] ?? []), 'is_numeric');
            if ($hours !== []) {
                $peaks[] = max($hours);
            }
        }

        return $peaks === [] ? null : (int) round(array_sum($peaks) / count($peaks));
    }

    /**
     * Metrics Instagram serves only as a day series, keyed "field|label|mode"
     * where mode is sum or avg.
     */
    private const DAILY_METRICS = [
        'new_followers|New followers|sum'      => 'follower_count',
        'replies|Replies|sum'                  => 'replies',
        'link_taps|Link taps|sum'              => 'profile_links_taps',
        'content_views|Content views|sum'      => 'content_views',
        'online_followers|Followers online|avg' => 'online_followers',
    ];

    /** Window aggregates beyond the five shared KPIs, keyed "field|label". */
    private const EXTRA_METRICS = [
        'likes|Likes'                     => 'likes',
        'comments|Comments'               => 'comments',
        'shares|Shares'                   => 'shares',
        'saves|Saves'                     => 'saves',
        'website_clicks|Website clicks'   => 'website_clicks',
        'accounts_engaged|Accounts engaged' => 'accounts_engaged',
        'reposts|Reposts'                 => 'reposts',
    ];

    private const DEMOGRAPHIC_BREAKDOWNS = [
        'age'     => 'Followers by age',
        'gender'  => 'Followers by gender',
        'country' => 'Followers by country',
        'city'    => 'Followers by city',
    ];

    private const GENDER_LABELS = ['F' => 'Female', 'M' => 'Male', 'U' => 'Unknown'];

    /**
     * Breakdowns Instagram serves on top of the plain totals (checked live
     * 2026-12-13): content type, followers vs non-followers, follows vs
     * unfollows, link taps by button, engaged/reached audience demographics,
     * the profile and the posts of the period. All requests go out together;
     * anything Instagram declines (e.g. "Not enough users") is left out.
     *
     * @return array{0: array<int,array<string,mixed>>, 1: array<int,array<string,mixed>>}
     */
    private function accountBreakdowns(string $igId, string $token, \DateTimeInterface $from, \DateTimeInterface $to): array
    {
        $url = $this->graphBase()."/{$igId}/insights";
        $window = ['period' => 'day', 'metric_type' => 'total_value', 'since' => $from->getTimestamp(), 'until' => $to->getTimestamp(), 'access_token' => $token];

        $requests = [];
        foreach (self::ACCOUNT_BREAKDOWNS as $key => [$metric, $breakdown]) {
            $requests[$key] = [$url, ['metric' => $metric, 'breakdown' => $breakdown] + $window];
        }
        foreach (['engaged_audience_demographics' => 'Engaged audience', 'reached_audience_demographics' => 'Reached audience'] as $metric => $label) {
            foreach (['age', 'gender', 'country', 'city'] as $dimension) {
                $requests["{$metric}|{$dimension}"] = [$url, ['metric' => $metric, 'period' => 'lifetime', 'timeframe' => 'this_month', 'metric_type' => 'total_value', 'breakdown' => $dimension, 'access_token' => $token]];
            }
        }
        $requests['profile'] = [$this->graphBase()."/{$igId}", ['fields' => 'username,name,followers_count,follows_count,media_count,website', 'access_token' => $token]];
        $requests['media'] = [$this->graphBase()."/{$igId}/media", ['fields' => 'id,caption,media_type,media_product_type,timestamp,like_count,comments_count', 'since' => $from->getTimestamp(), 'until' => $to->getTimestamp(), 'limit' => 25, 'access_token' => $token]];

        $responses = Http::pool(fn ($pool) => array_map(
            fn (string $key) => $pool->as($key)->get($requests[$key][0], $requests[$key][1]),
            array_keys($requests),
        ));
        $ok = fn (string $key) => ($responses[$key] ?? null) instanceof \Illuminate\Http\Client\Response && $responses[$key]->successful() ? $responses[$key] : null;
        $results = fn (string $key) => $ok($key)?->json('data.0.total_value.breakdowns.0.results') ?? [];

        $extras = [];
        $breakdowns = [];

        // follows_and_unfollows: FOLLOWER = people who followed, NON_FOLLOWER = who unfollowed.
        $flow = [];
        foreach ($results('follows_and_unfollows') as $row) {
            $flow[$row['dimension_values'][0] ?? ''] = (int) ($row['value'] ?? 0);
        }
        if ($ok('follows_and_unfollows')) {
            $extras[] = ['key' => 'follows', 'label' => 'Follows', 'value' => $flow['FOLLOWER'] ?? 0, 'format' => 'number'];
            $extras[] = ['key' => 'unfollows', 'label' => 'Unfollows', 'value' => $flow['NON_FOLLOWER'] ?? 0, 'format' => 'number'];
            $breakdowns[] = ['key' => 'follow_flow', 'label' => 'Follows vs unfollows', 'type' => 'bar', 'rows' => [
                ['label' => 'Follows', 'value' => $flow['FOLLOWER'] ?? 0],
                ['label' => 'Unfollows', 'value' => $flow['NON_FOLLOWER'] ?? 0],
            ]];
        }

        foreach (self::ACCOUNT_BREAKDOWNS as $key => [$metric, $breakdown, $label]) {
            if ($key === 'follows_and_unfollows' || ! $ok($key)) {
                continue;
            }
            $rows = array_map(fn ($row) => [
                'label' => self::BREAKDOWN_LABELS[$row['dimension_values'][0] ?? ''] ?? ucwords(strtolower(str_replace('_', ' ', (string) ($row['dimension_values'][0] ?? '')))),
                'value' => (int) ($row['value'] ?? 0),
            ], $results($key));
            usort($rows, fn ($a, $b) => $b['value'] <=> $a['value']);
            $breakdowns[] = ['key' => $key, 'label' => $label, 'type' => 'bar', 'rows' => $rows];
        }

        foreach (['engaged_audience_demographics' => 'Engaged audience', 'reached_audience_demographics' => 'Reached audience'] as $metric => $label) {
            foreach (['age', 'gender', 'country', 'city'] as $dimension) {
                $rows = [];
                foreach ($results("{$metric}|{$dimension}") as $entry) {
                    $name = (string) ($entry['dimension_values'][0] ?? '');
                    $rows[] = ['label' => $dimension === 'gender' ? (self::GENDER_LABELS[$name] ?? $name) : $name, 'value' => (int) ($entry['value'] ?? 0)];
                }
                if ($rows === []) {
                    continue;
                }
                $dimension === 'age' ? usort($rows, fn ($a, $b) => strcmp($a['label'], $b['label'])) : usort($rows, fn ($a, $b) => $b['value'] <=> $a['value']);
                $breakdowns[] = ['key' => "{$metric}_{$dimension}", 'label' => "{$label} by {$dimension} (this month)", 'type' => 'bar', 'rows' => array_slice($rows, 0, 10)];
            }
        }

        if ($profile = $ok('profile')?->json()) {
            $breakdowns[] = ['key' => 'ig_profile', 'label' => 'Profile', 'type' => 'table', 'columns' => ['Detail', 'Value'], 'records' => array_values(array_filter([
                ['Username', isset($profile['username']) ? '@'.$profile['username'] : ''],
                ['Name', (string) ($profile['name'] ?? '')],
                ['Followers', (string) ($profile['followers_count'] ?? 0)],
                ['Following', (string) ($profile['follows_count'] ?? 0)],
                ['Posts', (string) ($profile['media_count'] ?? 0)],
                ['Website', (string) ($profile['website'] ?? '')],
            ], fn ($row) => $row[1] !== ''))];
            $extras[] = ['key' => 'following', 'label' => 'Following', 'value' => (int) ($profile['follows_count'] ?? 0), 'format' => 'number'];
            $extras[] = ['key' => 'posts_total', 'label' => 'Posts (all time)', 'value' => (int) ($profile['media_count'] ?? 0), 'format' => 'number'];
        }

        $media = $ok('media')?->json('data') ?? [];
        $breakdowns[] = ['key' => 'top_posts', 'label' => 'Posts in this period', 'type' => 'table',
            'columns' => ['Post', 'Type', 'Date', 'Views', 'Reach', 'Likes', 'Comments', 'Shares', 'Saves', 'Interactions'],
            'records' => $this->mediaRows($media, $token)];
        $extras[] = ['key' => 'posts_period', 'label' => 'Posts in period', 'value' => count($media), 'format' => 'number'];

        return [$extras, $breakdowns];
    }

    /** key => [metric, breakdown, label]. */
    private const ACCOUNT_BREAKDOWNS = [
        'follows_and_unfollows'     => ['follows_and_unfollows', 'follow_type', 'Follows vs unfollows'],
        'views_by_type'             => ['views', 'media_product_type', 'Views by content type'],
        'reach_by_type'             => ['reach', 'media_product_type', 'Reach by content type'],
        'interactions_by_type'      => ['total_interactions', 'media_product_type', 'Interactions by content type'],
        'likes_by_type'             => ['likes', 'media_product_type', 'Likes by content type'],
        'comments_by_type'          => ['comments', 'media_product_type', 'Comments by content type'],
        'shares_by_type'            => ['shares', 'media_product_type', 'Shares by content type'],
        'saves_by_type'             => ['saves', 'media_product_type', 'Saves by content type'],
        'views_by_follow'           => ['views', 'follow_type', 'Views: followers vs non-followers'],
        'reach_by_follow'           => ['reach', 'follow_type', 'Reach: followers vs non-followers'],
        'link_taps_by_button'       => ['profile_links_taps', 'contact_button_type', 'Profile link taps by button'],
    ];

    private const BREAKDOWN_LABELS = [
        'POST' => 'Posts', 'FEED' => 'Post', 'REEL' => 'Reels', 'REELS' => 'Reel', 'STORY' => 'Stories', 'CAROUSEL_CONTAINER' => 'Carousels', 'AD' => 'Ads', 'IGTV' => 'Videos',
        'FOLLOWER' => 'Followers', 'NON_FOLLOWER' => 'Non-followers', 'UNKNOWN' => 'Unknown',
        'BOOK_NOW' => 'Book now', 'CALL' => 'Call', 'DIRECTION' => 'Directions', 'EMAIL' => 'Email', 'TEXT' => 'Text', 'INSTANT_EXPERIENCE' => 'Instant experience',
    ];

    /**
     * Per-post metrics for the period's media, one pooled request each. Reels
     * and feed posts accept different metric sets; a rejected set falls back
     * to the common one so a single odd post never empties the table.
     *
     * @param  array<int, array<string,mixed>>  $media
     * @return array<int, array<int, string|int>>
     */
    private function mediaRows(array $media, string $token): array
    {
        if ($media === []) {
            return [];
        }

        $common = 'views,reach,likes,comments,shares,saved,total_interactions';
        $setFor = fn (array $m) => match ($m['media_product_type'] ?? '') {
            'REELS' => $common.',ig_reels_avg_watch_time,ig_reels_video_view_total_time',
            'STORY' => 'views,reach,replies,shares,total_interactions',
            default => $common.',profile_visits,follows',
        };

        $first = Http::pool(fn ($pool) => array_map(
            fn (array $m) => $pool->as($m['id'])->get($this->graphBase()."/{$m['id']}/insights", ['metric' => $setFor($m), 'access_token' => $token]),
            $media,
        ));

        $rows = [];
        foreach ($media as $m) {
            $resp = $first[$m['id']] ?? null;
            if (! $resp instanceof \Illuminate\Http\Client\Response || $resp->failed()) {
                $resp = Http::get($this->graphBase()."/{$m['id']}/insights", ['metric' => $common, 'access_token' => $token]);
            }
            $data = $resp->successful() ? ($resp->json('data') ?? []) : [];
            $v = fn (string $name) => (int) (data_get(collect($data)->firstWhere('name', $name), 'values.0.value') ?? data_get(collect($data)->firstWhere('name', $name), 'total_value.value') ?? 0);
            $caption = trim((string) ($m['caption'] ?? ''));

            $rows[] = [
                $caption === '' ? '(no caption)' : mb_strimwidth($caption, 0, 80, '…'),
                self::BREAKDOWN_LABELS[$m['media_product_type'] ?? ''] ?? ucfirst(strtolower((string) ($m['media_type'] ?? ''))),
                substr((string) ($m['timestamp'] ?? ''), 0, 10),
                $v('views'),
                $v('reach'),
                $v('likes') ?: (int) ($m['like_count'] ?? 0),
                $v('comments') ?: (int) ($m['comments_count'] ?? 0),
                $v('shares'),
                $v('saved'),
                $v('total_interactions'),
            ];
        }

        usort($rows, fn ($a, $b) => $b[3] <=> $a[3]); // most viewed first

        return $rows;
    }

    /**
     * Audience demographics. Instagram suppresses these below roughly 100
     * followers ("Not enough users"), so each breakdown is requested on its own
     * and simply omitted when unavailable.
     *
     * @return array<int, array<string,mixed>>
     */
    private function followerDemographics(string $token, string $igId): array
    {
        // The four dimensions are independent requests, so they go out together
        // — sequentially they cost four round trips of pure waiting.
        $dimensions = array_keys(self::DEMOGRAPHIC_BREAKDOWNS);

        $responses = Http::pool(fn ($pool) => array_map(
            fn (string $dimension) => $pool->as($dimension)->get($this->graphBase()."/{$igId}/insights", [
                'metric'       => 'follower_demographics',
                'period'       => 'lifetime',
                'metric_type'  => 'total_value',
                'breakdown'    => $dimension,
                'access_token' => $token,
            ]),
            $dimensions,
        ));

        $breakdowns = [];

        foreach (self::DEMOGRAPHIC_BREAKDOWNS as $dimension => $label) {
            $resp = $responses[$dimension] ?? null;

            if (! $resp instanceof \Illuminate\Http\Client\Response || $resp->failed()) {
                continue;
            }

            $results = $resp->json('data.0.total_value.breakdowns.0.results') ?? [];
            $rows    = [];

            foreach ($results as $entry) {
                $name = $entry['dimension_values'][0] ?? null;
                if ($name === null) {
                    continue;
                }

                $rows[] = [
                    'label' => $dimension === 'gender' ? (self::GENDER_LABELS[$name] ?? $name) : (string) $name,
                    'value' => (int) ($entry['value'] ?? 0),
                ];
            }

            if ($rows === []) {
                continue;
            }

            // Age reads naturally in bracket order; the rest rank by size, and
            // the long tail of cities/countries is trimmed to the top 10.
            if ($dimension === 'age') {
                usort($rows, fn ($a, $b) => strcmp($a['label'], $b['label']));
            } else {
                usort($rows, fn ($a, $b) => $b['value'] <=> $a['value']);
                $rows = array_slice($rows, 0, 10);
            }

            $breakdowns[] = ['key' => "followers_{$dimension}", 'label' => $label, 'type' => 'bar', 'rows' => $rows];
        }

        return $breakdowns;
    }

    /* ------------------------------------------------------------------ */
    /* Helpers */
    /* ------------------------------------------------------------------ */

    private function normalizeMedia(array $postData): array
    {
        $raw = $postData['media'] ?? [];

        if (empty($raw) && ! empty($postData['media_url'])) {
            $raw = [[
                'url' => $postData['media_url'],
                'is_video' => $postData['is_video'] ?? null,
            ]];
        }

        $out = [];
        foreach ($raw as $entry) {
            $url = $entry['url'] ?? null;
            if (! $url && ! empty($entry['path'])) {
                try {
                    $url = Storage::disk('public')->url($entry['path']);
                } catch (\Throwable) {
                    $url = null;
                }
            }
            if (! $url) {
                continue;
            }

            $isVideo = isset($entry['is_video'])
                ? (bool) $entry['is_video']
                : $this->urlIsVideo($url);

            $out[] = ['url' => $url, 'is_video' => $isVideo];
        }

        return $out;
    }

    private function urlIsVideo(string $url): bool
    {
        $path = parse_url($url, PHP_URL_PATH) ?: '';
        $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));

        return in_array($ext, self::VIDEO_EXTENSIONS, true);
    }

    private function createMediaContainer(string $userId, string $token, array $item, string $caption, bool $isCarouselChild): string
    {
        $params = ['access_token' => $token];

        if ($item['is_video']) {
            $params['media_type'] = $isCarouselChild ? 'VIDEO' : 'REELS';
            $params['video_url'] = $item['url'];
        } else {
            $params['image_url'] = $item['url'];
        }

        if ($isCarouselChild) {
            $params['is_carousel_item'] = 'true';
        } else {
            $params['caption'] = $caption;
        }

        $resp = Http::post($this->graphBase()."/{$userId}/media", $params)->throw()->json();
        $id = $resp['id'] ?? null;

        if (! $id) {
            throw new RuntimeException('Instagram did not return a media container id.');
        }

        return $id;
    }

    private function waitForContainerReady(string $containerId, string $token): void
    {
        for ($attempt = 0; $attempt < self::VIDEO_POLL_MAX_ATTEMPTS; $attempt++) {
            $status = Http::get($this->graphBase()."/{$containerId}", [
                'fields' => 'status_code,status',
                'access_token' => $token,
            ])->json();

            $code = $status['status_code'] ?? null;

            if ($code === 'FINISHED') {
                return;
            }
            if ($code === 'ERROR' || $code === 'EXPIRED') {
                throw new RuntimeException('Instagram container failed: '.($status['status'] ?? $code));
            }

            sleep(self::VIDEO_POLL_INTERVAL_SECONDS);
        }

        throw new RuntimeException('Instagram container did not finish processing in time.');
    }

    private function publishContainer(string $userId, string $token, string $containerId): string
    {
        $resp = Http::post($this->graphBase()."/{$userId}/media_publish", [
            'creation_id' => $containerId,
            'access_token' => $token,
        ])->throw()->json();

        $id = $resp['id'] ?? null;
        if (! $id) {
            throw new RuntimeException('Instagram did not return a published media id.');
        }

        return $id;
    }

    private function buildResult(string $mediaId, string $token): array
    {
        try {
            $resp = Http::get($this->graphBase()."/{$mediaId}", [
                'fields' => 'permalink',
                'access_token' => $token,
            ])->json();
            $permalink = $resp['permalink'] ?? null;
        } catch (\Throwable) {
            $permalink = null;
        }

        return [
            'id' => $mediaId,
            'url' => $permalink ?? $this->graphBase()."/{$mediaId}",
        ];
    }

    private function fetchInsightMetric(string $mediaId, string $token, string $metric): ?int
    {
        $response = Http::get($this->graphBase()."/{$mediaId}/insights", [
            'metric' => $metric,
            'access_token' => $token,
        ]);

        if ($response->failed()) {
            return null;
        }

        $item = collect($response->json('data') ?? [])->firstWhere('name', $metric);
        $value = data_get($item, 'values.0.value', data_get($item, 'total_value.value'));

        return is_numeric($value) ? (int) $value : null;
    }

    /* ------------------------------------------------------------------ */
    /* Unified login: see InstagramUnifiedLogin                          */
    /* ------------------------------------------------------------------ */

    protected function graphBase(): string
    {
        return $this->unified()
            ? 'https://graph.facebook.com/'.$this->graphVersion()
            : self::GRAPH_BASE;
    }

    private function clientId(): string
    {
        return (string) (config('services.instagram.client_id') ?: config('services.facebook.client_id') ?: '');
    }

    private function clientSecret(): string
    {
        return (string) (config('services.instagram.client_secret') ?: config('services.facebook.client_secret') ?: '');
    }
}
