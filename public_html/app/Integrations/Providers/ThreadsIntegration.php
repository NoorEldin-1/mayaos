<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Integrations\Support\PageInsightSeries;
use App\Models\Integration;
use App\Models\Post;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

class ThreadsIntegration extends AbstractIntegration
{
    private const AUTH_URL = 'https://threads.net/oauth/authorize';

    private const TOKEN_URL = 'https://graph.threads.net/oauth/access_token';

    private const LONG_TOKEN_URL = 'https://graph.threads.net/access_token';

    private const GRAPH_BASE = 'https://graph.threads.net/v1.0';

    private const MAX_CAROUSEL = 20;

    private const VIDEO_POLL_INTERVAL_SECONDS = 3;

    private const VIDEO_POLL_MAX_ATTEMPTS = 40; // ~2 minutes

    private const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v'];

    public function identifier(): string
    {
        return 'threads';
    }

    public function name(): string
    {
        return 'Threads';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/threads';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('threads_oauth_state', $state);

        return self::AUTH_URL.'?'.http_build_query([
            'client_id' => config('services.threads.client_id'),
            'redirect_uri' => $this->callbackUrl(),
            'scope' => 'threads_basic,threads_content_publish,threads_manage_insights',
            'response_type' => 'code',
            'state' => $state,
        ]);
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('threads_oauth_state');
        if (! $expected || ! isset($params['state']) || ! hash_equals($expected, (string) $params['state'])) {
            throw new RuntimeException('Invalid OAuth state. Please try connecting again.');
        }

        // Exchange code for short-lived token
        $shortResp = Http::asForm()->post(self::TOKEN_URL, [
            'client_id' => config('services.threads.client_id'),
            'client_secret' => config('services.threads.client_secret'),
            'code' => $params['code'],
            'grant_type' => 'authorization_code',
            'redirect_uri' => $this->callbackUrl(),
        ])->throw()->json();

        // Exchange for long-lived token (60 days)
        $longResp = Http::get(self::LONG_TOKEN_URL, [
            'grant_type' => 'th_exchange_token',
            'client_secret' => config('services.threads.client_secret'),
            'access_token' => $shortResp['access_token'],
        ])->throw()->json();

        $longToken = $longResp['access_token'];
        $userId = $shortResp['user_id'];

        // Fetch user profile
        $user = Http::get(self::GRAPH_BASE."/{$userId}", [
            'fields' => 'id,username,name,threads_profile_picture_url,threads_biography',
            'access_token' => $longToken,
        ])->throw()->json();

        return [
            'name' => $user['name'] ?? $user['username'] ?? '',
            'username' => $user['username'] ?? '',
            'profile_picture' => $user['threads_profile_picture_url'] ?? null,
            'provider_identifier' => (string) $userId,
            'access_token' => $longToken,
            'token_expiration' => isset($longResp['expires_in'])
                ? now()->addSeconds($longResp['expires_in'])->toDateTimeString()
                : null,
        ];
    }

    public function publish(Integration $integration, array $postData): array
    {
        $userId = $integration->provider_identifier;
        $token = $integration->access_token;
        if (! $token) {
            throw new RuntimeException('Threads integration has no access token. Reconnect the account.');
        }

        $content = (string) ($postData['content'] ?? '');
        $items = $this->normalizeMedia($postData);

        // Text-only post.
        if (empty($items)) {
            $containerId = $this->createContainer($userId, $token, [
                'media_type' => 'TEXT',
                'text' => $content,
            ]);

            return $this->publishContainer($integration, $userId, $token, $containerId);
        }

        // Single image or video.
        if (count($items) === 1) {
            $containerId = $this->createMediaContainer($userId, $token, $items[0], $content, isCarouselItem: false);
            $this->waitForContainerReady($containerId, $token);

            return $this->publishContainer($integration, $userId, $token, $containerId);
        }

        // Carousel (2+ items).
        if (count($items) > self::MAX_CAROUSEL) {
            $items = array_slice($items, 0, self::MAX_CAROUSEL);
        }

        $childIds = [];
        foreach ($items as $item) {
            $childIds[] = $this->createMediaContainer($userId, $token, $item, caption: '', isCarouselItem: true);
        }
        foreach ($childIds as $childId) {
            $this->waitForContainerReady($childId, $token);
        }

        $carouselId = $this->createContainer($userId, $token, [
            'media_type' => 'CAROUSEL',
            'text' => $content,
            'children' => implode(',', $childIds),
        ]);
        $this->waitForContainerReady($carouselId, $token);

        return $this->publishContainer($integration, $userId, $token, $carouselId);
    }

    public function fetchInsights(Integration $integration, Post $post): ?array
    {
        if (! $post->release_id || ! $integration->access_token) {
            return null;
        }

        $metrics = [];
        foreach (['views', 'likes', 'replies', 'reposts', 'quotes', 'shares'] as $metric) {
            $metrics[$metric] = $this->fetchInsightMetric($post->release_id, $integration->access_token, $metric);
        }

        if (collect($metrics)->every(fn (?int $value) => $value === null)) {
            return null;
        }

        return [
            'reach' => 0,
            'impressions' => $metrics['views'] ?? 0,
            'likes' => $metrics['likes'] ?? 0,
            'comments' => $metrics['replies'] ?? 0,
            'shares' => $metrics['shares'] ?? (($metrics['reposts'] ?? 0) + ($metrics['quotes'] ?? 0)),
            'clicks' => 0,
        ];
    }

    public function supportsPageInsights(): bool
    {
        return true; // threads_manage_insights is already requested at connect time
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

        $resp = Http::get(self::GRAPH_BASE.'/me/threads_insights', [
            'metric'       => 'views,likes,replies,reposts,quotes,clicks,followers_count',
            'since'        => $from->getTimestamp(),
            'until'        => min($to->getTimestamp(), time()), // Threads rejects a future until
            'access_token' => $token,
        ]);

        $this->guardInsightsResponse($resp, 'Threads');

        if ($resp->failed()) {
            return null;
        }

        $data = $resp->json('data') ?? [];

        // `views` is the only Threads metric with a day-by-day breakdown; the
        // rest arrive as aggregates for the window.
        $series = PageInsightSeries::fromMetaInsights($data, ['impressions' => 'views']);
        $result = $series->toArray(PageInsightSeries::metaTotalValue($data, 'followers_count'));

        if ($result['totals']['impressions'] === 0) {
            $result['totals']['impressions'] = PageInsightSeries::metaTotalValue($data, 'views');
        }

        // Threads exposes no reach metric — leave it at zero rather than
        // passing impressions off as something it isn't.
        $result['totals']['engagement'] = PageInsightSeries::metaTotalValue($data, 'likes')
            + PageInsightSeries::metaTotalValue($data, 'replies')
            + PageInsightSeries::metaTotalValue($data, 'reposts')
            + PageInsightSeries::metaTotalValue($data, 'quotes');

        $result['extra'] = [];
        foreach (self::EXTRA_METRICS as $spec => $metric) {
            [$key, $label] = explode('|', $spec);
            $result['extra'][] = [
                'key'    => $key,
                'label'  => $label,
                'value'  => PageInsightSeries::metaTotalValue($data, $metric),
                'format' => 'number',
            ];
        }

        // Link clicks arrive per link (link_total_values) rather than as one value.
        $clicks = collect($data)->firstWhere('name', 'clicks') ?? [];
        $clickTotal = array_sum(array_map(fn ($l) => (int) ($l['value'] ?? 0), $clicks['link_total_values'] ?? []))
            ?: (int) ($clicks['total_value']['value'] ?? 0)
            ?: array_sum(array_map(fn ($p) => (int) ($p['value'] ?? 0), $clicks['values'] ?? []));
        $result['extra'][] = ['key' => 'link_clicks', 'label' => 'Link clicks', 'value' => $clickTotal, 'format' => 'number'];

        $views = (int) $result['totals']['impressions'];
        $result['extra'][] = [
            'key'    => 'engagement_rate',
            'label'  => 'Engagement rate (per view)',
            'value'  => $views > 0 ? round(100 * (int) $result['totals']['engagement'] / $views, 1) : 0,
            'format' => 'percent',
        ];

        $result['breakdowns'] = $this->followerDemographics($token);

        $links = array_map(fn ($l) => ['label' => (string) ($l['link_url'] ?? '—'), 'value' => (int) ($l['value'] ?? 0)], $clicks['link_total_values'] ?? []);
        usort($links, fn ($a, $b) => $b['value'] <=> $a['value']);
        $result['breakdowns'][] = ['key' => 'link_clicks', 'label' => 'Link clicks by URL', 'type' => 'bar', 'rows' => array_slice($links, 0, 10)];

        $result['breakdowns'][] = ['key' => 'engagement_mix', 'label' => 'Engagement mix', 'type' => 'bar', 'rows' => array_map(
            fn ($m) => ['label' => ucfirst($m), 'value' => PageInsightSeries::metaTotalValue($data, $m)],
            ['likes', 'replies', 'reposts', 'quotes'],
        )];

        $profile = Http::get(self::GRAPH_BASE.'/me', ['fields' => 'username,name,threads_biography,is_verified', 'access_token' => $token]);
        if ($profile->successful()) {
            $p = $profile->json();
            $result['breakdowns'][] = ['key' => 'threads_profile', 'label' => 'Profile', 'type' => 'table', 'columns' => ['Detail', 'Value'], 'records' => array_values(array_filter([
                ['Username', isset($p['username']) ? '@'.$p['username'] : ''],
                ['Name', (string) ($p['name'] ?? '')],
                ['Followers', (string) $result['totals']['followers']],
                ['Verified', ! empty($p['is_verified']) ? 'Yes' : 'No'],
                ['Bio', (string) ($p['threads_biography'] ?? '')],
            ], fn ($row) => $row[1] !== ''))];
        }

        $posts = $this->periodPosts($token, $from, $to);
        $count = count($posts);
        $sum   = fn (string $k) => array_sum(array_column($posts, $k));

        $result['extra'][] = ['key' => 'posts_period', 'label' => 'Posts in period', 'value' => $count, 'format' => 'number'];
        // Shares and per-post clicks exist only per post on Threads (the account
        // endpoint has no `shares`), so these totals cover the period's posts.
        $result['extra'][] = ['key' => 'post_shares', 'label' => 'Shares (posts in period)', 'value' => $sum('shares'), 'format' => 'number'];
        $result['extra'][] = ['key' => 'post_clicks', 'label' => 'Post link clicks (posts in period)', 'value' => $sum('clicks'), 'format' => 'number'];
        $result['extra'][] = ['key' => 'avg_views_post', 'label' => 'Average views per post', 'value' => $count > 0 ? (int) round($sum('views') / $count) : 0, 'format' => 'number'];

        $byType = [];
        foreach ($posts as $p) {
            $byType[$p['type']]['views'] = ($byType[$p['type']]['views'] ?? 0) + $p['views'];
            $byType[$p['type']]['posts'] = ($byType[$p['type']]['posts'] ?? 0) + 1;
        }
        uasort($byType, fn ($a, $b) => $b['views'] <=> $a['views']);
        if ($byType !== []) {
            $result['breakdowns'][] = ['key' => 'views_by_type', 'label' => 'Views by post type', 'type' => 'bar',
                'rows' => array_map(fn ($t, $v) => ['label' => $t, 'value' => $v['views']], array_keys($byType), $byType)];
            $result['breakdowns'][] = ['key' => 'posts_by_type', 'label' => 'Posts by type', 'type' => 'bar',
                'rows' => array_map(fn ($t, $v) => ['label' => $t, 'value' => $v['posts']], array_keys($byType), $byType)];
        }

        $result['breakdowns'][] = ['key' => 'top_posts', 'label' => 'Posts in this period', 'type' => 'table',
            'columns' => ['Post', 'Type', 'Date', 'Views', 'Likes', 'Replies', 'Reposts', 'Quotes', 'Shares', 'Clicks', 'Post link'],
            'records' => array_map(fn (array $p) => [
                $p['text'], $p['type'], $p['date'], $p['views'], $p['likes'], $p['replies'],
                $p['reposts'], $p['quotes'], $p['shares'], $p['clicks'], $p['permalink'],
            ], $posts)];

        return $result;
    }

    /** Most posts listed per period; Threads pages them 25 at a time. */
    private const MAX_PERIOD_POSTS = 100;

    /**
     * The account's posts in the window with their lifetime metrics, sorted by
     * views (up to MAX_PERIOD_POSTS; insights fetched in pooled batches).
     *
     * @return array<int, array{text:string,type:string,date:string,permalink:string,views:int,likes:int,replies:int,reposts:int,quotes:int,shares:int,clicks:int}>
     */
    private function periodPosts(string $token, \DateTimeInterface $from, \DateTimeInterface $to): array
    {
        $posts = [];
        $url    = self::GRAPH_BASE.'/me/threads';
        $query  = [
            'fields' => 'id,media_type,text,timestamp,permalink,is_quote_post', 'since' => $from->getTimestamp(),
            'until' => min($to->getTimestamp(), time()), 'limit' => 25, 'access_token' => $token,
        ];

        while ($url && count($posts) < self::MAX_PERIOD_POSTS) {
            // The `next` URL already carries every parameter; passing even an
            // empty query array would make the client strip them.
            $resp = $query === null ? Http::get($url) : Http::get($url, $query);
            if ($resp->failed()) {
                break;
            }
            $posts = array_merge($posts, $resp->json('data') ?? []);
            $url   = $resp->json('paging.next');
            $query = null;
        }
        $posts = array_slice($posts, 0, self::MAX_PERIOD_POSTS);

        if ($posts === []) {
            return [];
        }

        $metrics = ['views', 'likes', 'replies', 'reposts', 'quotes', 'shares', 'clicks'];
        $responses = [];
        foreach (array_chunk($posts, 25) as $chunk) {
            $responses += Http::pool(fn ($pool) => array_map(
                fn (array $p) => $pool->as($p['id'])->get(self::GRAPH_BASE."/{$p['id']}/insights", ['metric' => implode(',', $metrics), 'access_token' => $token]),
                $chunk,
            ));
        }

        $rows = [];
        foreach ($posts as $p) {
            $resp = $responses[$p['id']] ?? null;
            $data = $resp instanceof \Illuminate\Http\Client\Response && $resp->successful() ? ($resp->json('data') ?? []) : [];
            $v = fn (string $name) => (int) (data_get(collect($data)->firstWhere('name', $name), 'values.0.value') ?? data_get(collect($data)->firstWhere('name', $name), 'total_value.value') ?? 0);
            $text = trim((string) ($p['text'] ?? ''));
            $type = ucfirst(strtolower(str_replace('_', ' ', (string) ($p['media_type'] ?? ''))));
            if (! empty($p['is_quote_post'])) {
                $type .= ' (quote)';
            }

            $row = [
                'text'      => $text === '' ? '(no text)' : mb_strimwidth($text, 0, 80, '…'),
                'type'      => $type,
                'date'      => substr((string) ($p['timestamp'] ?? ''), 0, 10),
                'permalink' => (string) ($p['permalink'] ?? ''),
            ];
            foreach ($metrics as $m) {
                $row[$m] = $v($m);
            }
            $rows[] = $row;
        }

        usort($rows, fn ($a, $b) => $b['views'] <=> $a['views']);

        return $rows;
    }

    /** The engagement components, exposed individually as well as summed. */
    private const EXTRA_METRICS = [
        'likes|Likes'     => 'likes',
        'replies|Replies' => 'replies',
        'reposts|Reposts' => 'reposts',
        'quotes|Quotes'   => 'quotes',
    ];

    private const DEMOGRAPHIC_BREAKDOWNS = [
        'age'     => 'Followers by age',
        'gender'  => 'Followers by gender',
        'country' => 'Followers by country',
        'city'    => 'Followers by city',
    ];

    private const GENDER_LABELS = ['F' => 'Female', 'M' => 'Male', 'U' => 'Unknown'];

    /**
     * Audience demographics. Like Instagram, Threads suppresses these on small
     * accounts, so each dimension is requested separately and omitted on error.
     *
     * @return array<int, array<string,mixed>>
     */
    private function followerDemographics(string $token): array
    {
        $breakdowns = [];

        foreach (self::DEMOGRAPHIC_BREAKDOWNS as $dimension => $label) {
            $resp = Http::get(self::GRAPH_BASE.'/me/threads_insights', [
                'metric'       => 'follower_demographics',
                'breakdown'    => $dimension,
                'access_token' => $token,
            ]);

            if ($resp->failed()) {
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
    /* Publish helpers */
    /* ------------------------------------------------------------------ */

    /**
     * Normalize the post media into [['url' => ..., 'is_video' => bool], ...].
     * Accepts the `media` array passed by ProcessScheduledPostJob (each entry
     * has url/path), and falls back to a legacy `media_url` scalar.
     */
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

    private function createMediaContainer(string $userId, string $token, array $item, string $caption, bool $isCarouselItem): string
    {
        $params = [];

        if ($item['is_video']) {
            $params['media_type'] = 'VIDEO';
            $params['video_url'] = $item['url'];
        } else {
            $params['media_type'] = 'IMAGE';
            $params['image_url'] = $item['url'];
        }

        if ($isCarouselItem) {
            $params['is_carousel_item'] = 'true';
        } elseif ($caption !== '') {
            $params['text'] = $caption;
        }

        return $this->createContainer($userId, $token, $params);
    }

    private function createContainer(string $userId, string $token, array $params): string
    {
        $params['access_token'] = $token;

        $resp = Http::post(self::GRAPH_BASE."/{$userId}/threads", $params)->throw()->json();
        $id = $resp['id'] ?? null;

        if (! $id) {
            throw new RuntimeException('Threads did not return a media container id.');
        }

        return $id;
    }

    /**
     * Image containers are usually ready immediately, but video (and carousel)
     * containers must finish processing before they can be published.
     */
    private function waitForContainerReady(string $containerId, string $token): void
    {
        for ($attempt = 0; $attempt < self::VIDEO_POLL_MAX_ATTEMPTS; $attempt++) {
            $status = Http::get(self::GRAPH_BASE."/{$containerId}", [
                'fields' => 'status,error_message',
                'access_token' => $token,
            ])->json();

            $code = $status['status'] ?? null;

            if ($code === 'FINISHED') {
                return;
            }
            if ($code === 'ERROR' || $code === 'EXPIRED') {
                throw new RuntimeException('Threads container failed: '.($status['error_message'] ?? $code));
            }

            sleep(self::VIDEO_POLL_INTERVAL_SECONDS);
        }

        throw new RuntimeException('Threads container did not finish processing in time.');
    }

    private function publishContainer(Integration $integration, string $userId, string $token, string $containerId): array
    {
        $publishResp = Http::post(self::GRAPH_BASE."/{$userId}/threads_publish", [
            'creation_id' => $containerId,
            'access_token' => $token,
        ])->throw()->json();

        $id = (string) ($publishResp['id'] ?? '');

        // The post's own permalink; the profile URL only if Threads doesn't give one.
        $permalink = $id !== ''
            ? Http::get(self::GRAPH_BASE."/{$id}", ['fields' => 'permalink', 'access_token' => $token])->json('permalink')
            : null;

        return [
            'id' => $id,
            'url' => $permalink ?: 'https://threads.net/@'.$integration->username,
        ];
    }

    private function fetchInsightMetric(string $mediaId, string $token, string $metric): ?int
    {
        $response = Http::get(self::GRAPH_BASE."/{$mediaId}/insights", [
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

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->access_token) {
            return $integration;
        }

        // Threads tokens are refreshed by extending them (they don't use refresh tokens)
        $resp = Http::get(self::LONG_TOKEN_URL, [
            'grant_type' => 'th_refresh_token',
            'access_token' => $integration->access_token,
        ])->throw()->json();

        return tap($integration)->update([
            'access_token' => $resp['access_token'],
            'token_expiration' => isset($resp['expires_in'])
                ? now()->addSeconds($resp['expires_in'])->toDateTimeString()
                : null,
        ]);
    }
}
