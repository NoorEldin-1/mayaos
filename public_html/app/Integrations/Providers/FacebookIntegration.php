<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Integrations\Support\FacebookTokenInvalid;
use App\Integrations\Support\MetaLoginDialog;
use App\Integrations\Support\MetaSystemUser;
use App\Integrations\Support\PageInsightSeries;
use App\Models\Integration;
use App\Models\Post;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

class FacebookIntegration extends AbstractIntegration
{
    public function identifier(): string
    {
        return 'facebook';
    }

    /**
     * Permissions requested at connect time. The Page-Insights subclass narrows
     * this to read-only — it must never hold pages_manage_posts.
     */
    protected function oauthScopes(): string
    {
        return 'pages_manage_posts,pages_read_engagement,pages_show_list,read_insights';
    }

    public function name(): string
    {
        return 'Facebook Page';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/facebook';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('facebook_oauth_state', $state);

        return $this->authUrl().'?'.MetaLoginDialog::query(
            (string) $this->clientId(),
            $this->callbackUrl(),
            $state,
            $this->oauthScopes(),
            $this->loginConfigId(),
        );
    }

    /** Facebook Login for Business configuration ID (replaces scope when set). */
    protected function loginConfigId(): ?string
    {
        return config('services.facebook.config_id');
    }

    public function handleCallback(array $params): array
    {
        // CSRF state check
        $expected = Session::pull('facebook_oauth_state');
        if (! $expected || $expected !== ($params['state'] ?? null)) {
            abort(403, 'Invalid OAuth state.');
        }

        // Exchange code for short-lived token
        $shortResp = Http::get($this->graphUrl('/oauth/access_token'), [
            'client_id' => $this->clientId(),
            'client_secret' => $this->clientSecret(),
            'redirect_uri' => $this->callbackUrl(),
            'code' => $params['code'],
        ])->throw()->json();

        // System-user configuration: a never-expiring token for the business
        // portfolio, one card per shared Page, chosen by the user.
        $appToken = $this->clientId().'|'.$this->clientSecret();
        if (MetaSystemUser::tokenType($this->graphUrl(), (string) $shortResp['access_token'], $appToken) === 'SYSTEM_USER') {
            return $this->systemUserPages((string) $shortResp['access_token']);
        }

        // Extend to long-lived user token (60 days)
        $longResp = Http::get($this->graphUrl('/oauth/access_token'), [
            'grant_type' => 'fb_exchange_token',
            'client_id' => $this->clientId(),
            'client_secret' => $this->clientSecret(),
            'fb_exchange_token' => $shortResp['access_token'],
        ])->throw()->json();

        $longToken = $longResp['access_token'];

        // Fetch user info + pages
        $user = Http::get($this->graphUrl('/me'), [
            'fields' => 'id,name,picture',
            'access_token' => $longToken,
        ])->throw()->json();

        $pages = $this->discoverPages($longToken);
        $selectedPage = $pages[0] ?? null;

        return [
            'name' => $selectedPage['name'] ?? $user['name'],
            'username' => $selectedPage['id'] ?? $user['id'],
            'profile_picture' => $this->pagePicture($selectedPage) ?? ($user['picture']['data']['url'] ?? null),
            'provider_identifier' => $user['id'],
            'access_token' => $longToken,
            'token_expiration' => isset($longResp['expires_in'])
                ? now()->addSeconds($longResp['expires_in'])->toDateTimeString()
                : null,
            'additional_settings' => [
                'pages' => $pages,
                'selected_page_id' => $selectedPage['id'] ?? null,
            ],
        ];
    }

    /**
     * One row per Page the system user can reach. Each card is keyed by its
     * Page id (a system user is no real Facebook user) and holds only its own
     * Page, so a Page the user didn't choose is never selectable.
     *
     * @return array<string,mixed>
     */
    private function systemUserPages(string $token): array
    {
        $pages = MetaSystemUser::pages($this->graphUrl(), $token);

        if ($pages === []) {
            throw new \RuntimeException(
                'No Facebook Page was shared. Connect again and select your Page. '
                .'With this login Meta only lists Pages that belong to a business portfolio.'
            );
        }

        $rows = array_map(fn (array $page) => [
            'name'                => (string) ($page['name'] ?? $page['id']),
            'username'            => $page['id'],
            'profile_picture'     => $this->pagePicture($page),
            'provider_identifier' => $page['id'],
            'access_token'        => $token,
            'token_expiration'    => null,
            'additional_settings' => [
                'login'            => 'system_user',
                'pages'            => [$page],
                'selected_page_id' => $page['id'],
            ],
        ], $pages);

        return $rows[0] + ['_accounts' => $rows, '_system_user' => true];
    }

    public function publish(Integration $integration, array $postData): array
    {
        $settings = $integration->additional_settings ?? [];
        $pages = $settings['pages'] ?? [];

        if (empty($pages)) {
            throw new \RuntimeException(
                'لم نعثر على صفحة Facebook متصلة. تأكد من أنك مسؤول (admin) لصفحة Facebook، ثم افصل الحساب وأعد ربطه.'
            );
        }

        $page = $this->selectedPage($settings);
        if (! $page) {
            throw new \RuntimeException(
                'The selected Facebook Page is no longer available. Select another Page or reconnect Facebook.'
            );
        }

        $pageId = $page['id'];
        $token = $page['access_token'] ?? null;

        if (! $token) {
            throw new \RuntimeException(
                'الصفحة المربوطة ليس لديها access token صالح. افصل الحساب وأعد ربطه من جديد.'
            );
        }

        $caption = (string) ($postData['content'] ?? '');
        $media = $this->normalizeMedia($postData);

        try {
            return $this->dispatchPost($pageId, $token, $caption, $media);
        } catch (FacebookTokenInvalid $e) {
            // Authorizing another Facebook connection for the same user replaces
            // the grant and invalidates previously-issued Page tokens. The user
            // token often still covers this Page — re-derive its token and retry
            // once before surfacing the reconnect error. A failed post is never
            // partially published, so the retry cannot double-post.
            $fresh = $this->rediscoverPages($integration);
            $freshToken = $fresh['access_token'] ?? null;

            if ($fresh === null || ! $freshToken || $freshToken === $token) {
                throw $e;
            }

            return $this->dispatchPost($pageId, $freshToken, $caption, $media);
        }
    }

    /**
     * Route to the right Graph endpoint for the content mix:
     *   - Text only        → /feed with message
     *   - Single image     → /photos with url + caption
     *   - Single video     → /videos with file_url + description
     *   - Multiple images  → unpublished /photos uploads + one /feed post
     *                        referencing them all (attached_media)
     *   - Videos in a mix  → Graph cannot attach videos to a feed post, so the
     *                        photos publish together and each video becomes its
     *                        own post, all carrying the caption. The first
     *                        created post is the one reported back.
     *
     * @param  array<int, array<string,mixed>>  $media
     * @return array<string,string>
     */
    private function dispatchPost(string $pageId, string $token, string $caption, array $media): array
    {
        if (empty($media)) {
            return $this->postText($pageId, $token, $caption);
        }

        if (count($media) === 1) {
            return $media[0]['is_video']
                ? $this->postVideo($pageId, $token, $media[0]['url'], $caption)
                : $this->postPhoto($pageId, $token, $media[0]['url'], $caption);
        }

        $photos = array_values(array_filter($media, fn (array $item) => ! $item['is_video']));
        $videos = array_values(array_filter($media, fn (array $item) => $item['is_video']));

        if ($videos === []) {
            return $this->postMultiPhoto($pageId, $token, $photos, $caption);
        }

        $results = [];

        if (count($photos) === 1) {
            $results[] = $this->postPhoto($pageId, $token, $photos[0]['url'], $caption);
        } elseif ($photos !== []) {
            $results[] = $this->postMultiPhoto($pageId, $token, $photos, $caption);
        }

        foreach ($videos as $video) {
            $results[] = $this->postVideo($pageId, $token, $video['url'], $caption);
        }

        return $results[0];
    }

    private function postText(string $pageId, string $token, string $message): array
    {
        $resp = Http::post($this->graphUrl("/{$pageId}/feed"), [
            'message' => $message,
            'access_token' => $token,
        ]);
        if ($resp->failed()) {
            $this->throwFriendlyError($resp);
        }

        $id = $resp->json()['id'] ?? '';

        return ['id' => $id, 'url' => 'https://facebook.com/'.$id];
    }

    private function postPhoto(string $pageId, string $token, string $imageUrl, string $caption): array
    {
        $resp = Http::post($this->graphUrl("/{$pageId}/photos"), [
            'url' => $imageUrl,
            'caption' => $caption,
            'access_token' => $token,
        ]);
        if ($resp->failed()) {
            $this->throwFriendlyError($resp);
        }

        $data = $resp->json();
        $postId = $data['post_id'] ?? $data['id'] ?? '';

        return ['id' => $postId, 'url' => 'https://facebook.com/'.$postId];
    }

    private function postVideo(string $pageId, string $token, string $videoUrl, string $description): array
    {
        $resp = Http::post($this->graphUrl("/{$pageId}/videos"), [
            'file_url' => $videoUrl,
            'description' => $description,
            'access_token' => $token,
        ]);
        if ($resp->failed()) {
            $this->throwFriendlyError($resp);
        }

        $data = $resp->json();
        $id = $data['post_id'] ?? $data['id'] ?? '';

        return ['id' => $id, 'url' => 'https://facebook.com/'.$id];
    }

    private function postMultiPhoto(string $pageId, string $token, array $photos, string $caption): array
    {
        // 1. Upload each photo as unpublished and collect its media_fbid.
        $attached = [];
        foreach ($photos as $item) {
            $up = Http::post($this->graphUrl("/{$pageId}/photos"), [
                'url' => $item['url'],
                'published' => 'false',
                'access_token' => $token,
            ]);
            if ($up->failed()) {
                $this->throwFriendlyError($up);
            }
            $id = $up->json()['id'] ?? null;
            if ($id) {
                $attached[] = $id;
            }
        }

        if ($attached === []) {
            throw new \RuntimeException('None of the images could be uploaded to Facebook.');
        }

        // 2. One feed post referencing every uploaded photo. This call must be
        //    FORM-encoded: attached_media uses bracketed parameter names, and
        //    inside a JSON body Graph reads them as unknown literal field names
        //    — the post then publishes with the text but WITHOUT the images.
        $params = [
            'message' => $caption,
            'access_token' => $token,
        ];
        foreach ($attached as $i => $mediaId) {
            $params["attached_media[{$i}]"] = json_encode(['media_fbid' => $mediaId]);
        }

        $resp = Http::asForm()->post($this->graphUrl("/{$pageId}/feed"), $params);
        if ($resp->failed()) {
            $this->throwFriendlyError($resp);
        }

        $id = $resp->json()['id'] ?? '';

        return ['id' => $id, 'url' => 'https://facebook.com/'.$id];
    }

    /**
     * Normalize the post media into [['url' => ..., 'is_video' => bool], ...].
     * Accepts the `media` array passed by ProcessScheduledPostJob (each entry
     * has url/path), and falls back to a legacy `media_url` scalar.
     *
     * @return array<int, array{url: string, is_video: bool}>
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
            $url = is_array($entry) ? ($entry['url'] ?? null) : (is_string($entry) ? $entry : null);
            if (! $url) {
                continue;
            }

            $path = parse_url($url, PHP_URL_PATH) ?: '';
            $ext  = strtolower(pathinfo($path, PATHINFO_EXTENSION));

            $out[] = [
                'url'      => $url,
                'is_video' => is_array($entry) && isset($entry['is_video']) && $entry['is_video'] !== null
                    ? (bool) $entry['is_video']
                    : in_array($ext, ['mp4', 'mov', 'm4v', 'avi', 'webm'], true),
            ];
        }

        return $out;
    }

    /**
     * Turn a failed Graph response into the right exception: token failures
     * (code 190, HTTP 401/403) become FacebookTokenInvalid so publish() can
     * self-heal; everything else surfaces the Graph error message.
     */
    private function throwFriendlyError(Response $resp): never
    {
        $error   = $resp->json('error') ?? [];
        $code    = (int) ($error['code'] ?? 0);
        $message = (string) ($error['message'] ?? 'Facebook rejected the request.');

        if ($code === 190 || in_array($resp->status(), [401, 403], true)) {
            throw new FacebookTokenInvalid(
                'انتهت صلاحية ربط Facebook أو تم سحبها. افصل الحساب وأعد ربطه من جديد.'
            );
        }

        throw new \RuntimeException('Facebook: '.$message);
    }

    public function fetchInsights(Integration $integration, Post $post): ?array
    {
        if (! $post->release_id) {
            return null;
        }

        $settings = $integration->additional_settings ?? [];
        $page = $this->pageForPost($settings, $post->release_id) ?? $this->selectedPage($settings);
        $token = $page['access_token'] ?? null;
        if (! $page || ! $token) {
            return null;
        }

        // post_impressions* were retired and like/comment counts on the post
        // object need pages_read_user_content; the insights edge serves views,
        // unique viewers, clicks and a like/comment/share breakdown instead.
        $insights = Http::get($this->graphUrl("/{$post->release_id}/insights"), [
            'metric' => implode(',', self::POST_METRICS),
            'access_token' => $token,
        ]);

        if ($insights->failed()) {
            return null;
        }

        $insightData = $insights->json('data') ?? [];
        $activity = (array) data_get(collect($insightData)->firstWhere('name', 'post_activity_by_action_type'), 'values.0.value', []);
        $reactions = (array) data_get(collect($insightData)->firstWhere('name', 'post_reactions_by_type_total'), 'values.0.value', []);

        return [
            'reach' => $this->insightValue($insightData, 'post_total_media_view_unique'),
            'impressions' => $this->insightValue($insightData, 'post_media_view'),
            'likes' => array_sum(array_map('intval', $reactions)) ?: (int) ($activity['like'] ?? 0),
            'comments' => (int) ($activity['comment'] ?? 0),
            'shares' => (int) ($activity['share'] ?? 0),
            'clicks' => $this->insightValue($insightData, 'post_clicks'),
        ];
    }

    /**
     * provider_identifier here is the Facebook USER id, not the Page — and one
     * user can administer several Pages. Insights belong to the Page, so that
     * is what identifies the account.
     */
    public function insightsAccountKey(Integration $integration): string
    {
        $page = $this->selectedPage($integration->additional_settings ?? []);

        return 'facebook:'.($page['id'] ?? $integration->provider_identifier ?: $integration->id);
    }

    public function supportsPageInsights(): bool
    {
        return true; // read_insights + pages_read_engagement are already requested at connect time
    }

    public function pageInsightsRequirement(): ?string
    {
        return null;
    }

    public function fetchPageInsights(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        $page  = $this->selectedPage($integration->additional_settings ?? []);
        $token = $page['access_token'] ?? null;
        if (! $page || ! $token) {
            return null;
        }

        $profile = Http::get($this->graphUrl("/{$page['id']}"), [
            'fields'       => 'name,username,category,followers_count,fan_count,talking_about_count,were_here_count,'
                              .'rating_count,overall_star_rating,verification_status,link',
            'access_token' => $token,
        ]);

        $wanted = array_merge(array_values(self::PAGE_INSIGHT_METRICS), array_values(self::PAGE_EXTRA_METRICS), [
            'page_follows',                        // daily follower count — the real follower trend
            'page_actions_post_reactions_total',   // reaction mix, returned as a breakdown dict
        ]);

        $this->guardInsightsResponse($profile, 'Facebook');

        $data = $this->pageInsightMetrics($page['id'], $token, $wanted, $from, $to);

        if ($profile->failed() && $data === []) {
            return null;
        }

        $series = PageInsightSeries::fromMetaInsights($data, self::PAGE_INSIGHT_METRICS);

        $followers = (int) ($profile->json('followers_count') ?? $profile->json('fan_count') ?? 0);
        $result    = $series->toArray($followers);

        // Unique viewers summed per day double-counts people who came back;
        // total_over_range is Meta's de-duplicated figure for the whole window.
        $uniqueViewers = $this->pageWindowTotal($page['id'], $token, 'page_total_media_view_unique', $from, $to);
        if ($uniqueViewers !== null) {
            $result['totals']['reach'] = $uniqueViewers;
        }

        // page_follows is a daily stock, so it fills the follower column of the
        // trend rather than being summed like the flow metrics.
        $followerByDay = PageInsightSeries::metaDailyValues($data, 'page_follows');
        foreach ($result['daily'] as $i => $row) {
            $result['daily'][$i]['followers'] = $followerByDay[$row['date']] ?? 0;
        }

        $result['extra'] = [];
        foreach (self::PAGE_EXTRA_METRICS as $spec => $metric) {
            [$key, $label, $format] = explode('|', $spec);
            $result['extra'][] = [
                'key'    => $key,
                'label'  => $label,
                'value'  => PageInsightSeries::metaSum($data, $metric),
                'format' => $format,
            ];
        }

        // Lifetime figure — Meta serves it only with period=lifetime.
        $engagedFollowers = $this->pageLifetimeValue($page['id'], $token, 'page_lifetime_engaged_followers_unique');
        if ($engagedFollowers !== null) {
            $result['extra'][] = ['key' => 'engaged_followers', 'label' => 'Engaged followers (lifetime)', 'value' => $engagedFollowers, 'format' => 'number'];
        }

        $views = (int) ($result['totals']['impressions'] ?? 0);
        $result['extra'][] = [
            'key'    => 'engagement_rate',
            'label'  => 'Engagement rate (per view)',
            'value'  => $views > 0 ? round(100 * (int) ($result['totals']['engagement'] ?? 0) / $views, 1) : 0,
            'format' => 'percent',
        ];

        $sum = fn (string $metric) => PageInsightSeries::metaSum($data, $metric);
        $breakdowns = [];

        $reactions = PageInsightSeries::metaBreakdownTotals($data, 'page_actions_post_reactions_total');
        if ($reactions !== []) {
            $breakdowns[] = ['key' => 'reactions', 'label' => 'Reactions by type', 'type' => 'bar', 'rows' => $this->labelledRows($reactions, self::REACTION_LABELS)];
        }

        $breakdowns[] = ['key' => 'video_paid_organic', 'label' => 'Video views: organic vs paid', 'type' => 'bar', 'rows' => [
            ['label' => 'Organic', 'value' => $sum('page_video_views_organic')],
            ['label' => 'Paid', 'value' => $sum('page_video_views_paid')],
        ]];
        $breakdowns[] = ['key' => 'video_start', 'label' => 'Video views: how they started', 'type' => 'bar', 'rows' => [
            ['label' => 'Autoplayed', 'value' => $sum('page_video_views_autoplayed')],
            ['label' => 'Clicked to play', 'value' => $sum('page_video_views_click_to_play')],
            ['label' => 'Repeat views', 'value' => $sum('page_video_repeat_views')],
        ]];
        $breakdowns[] = ['key' => 'follow_flow', 'label' => 'Follows vs unfollows', 'type' => 'bar', 'rows' => [
            ['label' => 'New follows', 'value' => $sum('page_daily_follows')],
            ['label' => 'Unfollows', 'value' => $sum('page_daily_unfollows')],
        ]];

        if ($profile->successful()) {
            $p = $profile->json();
            $breakdowns[] = ['key' => 'page_profile', 'label' => 'Page profile', 'type' => 'table', 'columns' => ['Detail', 'Value'], 'records' => array_values(array_filter([
                ['Name', (string) ($p['name'] ?? '')],
                ['Category', (string) ($p['category'] ?? '')],
                ['Followers', (string) ($p['followers_count'] ?? 0)],
                ['Page likes', (string) ($p['fan_count'] ?? 0)],
                ['Talking about this', (string) ($p['talking_about_count'] ?? 0)],
                ['Check-ins (were here)', (string) ($p['were_here_count'] ?? 0)],
                ['Ratings', (string) ($p['rating_count'] ?? 0)],
                ['Average rating', isset($p['overall_star_rating']) ? (string) $p['overall_star_rating'] : '—'],
                ['Verification', (string) ($p['verification_status'] ?? '—')],
            ], fn ($row) => $row[1] !== ''))];
        }

        $top = $this->topPosts($page['id'], $token, $from, $to);
        $breakdowns[] = ['key' => 'top_posts', 'label' => 'Posts in this period', 'type' => 'table',
            'columns' => ['Post', 'Date', 'Views', 'Viewers', 'Reactions', 'Comments', 'Shares', 'Clicks', 'Video views'],
            'records' => $top];

        $result['breakdowns'] = $breakdowns;
        $result['note'] = null;

        return $result;
    }

    /** A page metric over the whole window, de-duplicated by Meta (total_over_range). */
    private function pageWindowTotal(string $pageId, string $token, string $metric, \DateTimeInterface $from, \DateTimeInterface $to): ?int
    {
        $resp = Http::get($this->graphUrl("/{$pageId}/insights"), [
            'metric' => $metric, 'period' => 'total_over_range',
            'since' => $from->format('Y-m-d'), 'until' => $to->format('Y-m-d'), 'access_token' => $token,
        ]);
        $values = $resp->successful() ? ($resp->json('data.0.values') ?? []) : [];
        $value = $values ? (end($values)['value'] ?? null) : null;

        return is_numeric($value) ? (int) $value : null;
    }

    private function pageLifetimeValue(string $pageId, string $token, string $metric): ?int
    {
        $resp = Http::get($this->graphUrl("/{$pageId}/insights"), ['metric' => $metric, 'period' => 'lifetime', 'access_token' => $token]);
        $values = $resp->successful() ? ($resp->json('data.0.values') ?? []) : [];
        $value = $values ? (end($values)['value'] ?? null) : null;

        return is_numeric($value) ? (int) $value : null;
    }

    /**
     * Posts published in the window with their lifetime metrics (up to 25,
     * newest first). One pooled insights request per post.
     *
     * @return array<int, array<int, string|int>>
     */
    private function topPosts(string $pageId, string $token, \DateTimeInterface $from, \DateTimeInterface $to): array
    {
        $posts = Http::get($this->graphUrl("/{$pageId}/published_posts"), [
            'fields' => 'id,created_time,message,story,permalink_url',
            'since' => $from->getTimestamp(), 'until' => $to->getTimestamp(), 'limit' => 25, 'access_token' => $token,
        ])->json('data') ?? [];

        if ($posts === []) {
            return [];
        }

        $responses = Http::pool(fn ($pool) => array_map(
            fn (array $post) => $pool->as($post['id'])->get($this->graphUrl("/{$post['id']}/insights"), [
                'metric' => implode(',', self::POST_METRICS), 'access_token' => $token,
            ]),
            $posts,
        ));

        $rows = [];
        foreach ($posts as $post) {
            $resp = $responses[$post['id']] ?? null;
            $data = $resp instanceof \Illuminate\Http\Client\Response && $resp->successful() ? ($resp->json('data') ?? []) : [];
            $activity = (array) data_get(collect($data)->firstWhere('name', 'post_activity_by_action_type'), 'values.0.value', []);
            $reactions = (array) data_get(collect($data)->firstWhere('name', 'post_reactions_by_type_total'), 'values.0.value', []);
            $text = trim((string) ($post['message'] ?? $post['story'] ?? ''));

            $rows[] = [
                $text === '' ? '(no text)' : mb_strimwidth($text, 0, 80, '…'),
                substr((string) ($post['created_time'] ?? ''), 0, 10),
                $this->insightValue($data, 'post_media_view'),
                $this->insightValue($data, 'post_total_media_view_unique'),
                array_sum(array_map('intval', $reactions)) ?: (int) ($activity['like'] ?? 0),
                (int) ($activity['comment'] ?? 0),
                (int) ($activity['share'] ?? 0),
                $this->insightValue($data, 'post_clicks'),
                $this->insightValue($data, 'post_video_views'),
            ];
        }

        usort($rows, fn ($a, $b) => $b[2] <=> $a[2]); // most viewed first

        return $rows;
    }

    /** Post-level metrics Graph still serves (post_impressions* were retired). */
    private const POST_METRICS = [
        'post_media_view', 'post_total_media_view_unique', 'post_clicks',
        'post_activity_by_action_type', 'post_reactions_by_type_total', 'post_video_views',
    ];

    /**
     * Platform-specific scalars, keyed "field|label|format" => Graph metric.
     * Every page-level metric Graph v22 still serves (checked live 2026-12-13);
     * retired names are absent rather than silently returning zero.
     */
    private const PAGE_EXTRA_METRICS = [
        'organic_post_impressions|Organic post impressions|number' => 'page_posts_impressions_organic',
        'follows|New follows|number'                               => 'page_daily_follows',
        'follows_unique|Unique new followers|number'               => 'page_daily_follows_unique',
        'unfollows|Unfollows|number'                               => 'page_daily_unfollows',
        'unfollows_unique|Unique unfollowers|number'               => 'page_daily_unfollows_unique',
        'cta_clicks|Actions on Page|number'                        => 'page_total_actions',
        'video_views|Video views|number'                           => 'page_video_views',
        'video_views_organic|Organic video views|number'           => 'page_video_views_organic',
        'video_views_paid|Paid video views|number'                 => 'page_video_views_paid',
        'video_views_autoplayed|Autoplayed video views|number'     => 'page_video_views_autoplayed',
        'video_views_click|Click-to-play video views|number'       => 'page_video_views_click_to_play',
        'video_repeat_views|Repeat video views|number'             => 'page_video_repeat_views',
        'video_watch_time|Video watch time|duration_ms'            => 'page_video_view_time',
        'video_complete_30s|30s+ video views|number'               => 'page_video_complete_views_30s',
        'video_complete_30s_unique|Unique 30s+ viewers|number'     => 'page_video_complete_views_30s_unique',
        'video_complete_30s_organic|Organic 30s+ views|number'     => 'page_video_complete_views_30s_organic',
        'video_complete_30s_paid|Paid 30s+ views|number'           => 'page_video_complete_views_30s_paid',
        'video_complete_30s_auto|Autoplayed 30s+ views|number'     => 'page_video_complete_views_30s_autoplayed',
        'video_complete_30s_click|Click-to-play 30s+ views|number' => 'page_video_complete_views_30s_click_to_play',
        'video_complete_30s_repeat|Repeat 30s+ views|number'       => 'page_video_complete_views_30s_repeat_views',
        'new_conversations|New message conversations|number'       => 'page_messages_new_conversations_unique',
        'blocked_conversations|Blocked conversations|number'       => 'page_messages_blocked_conversations_unique',
        'reported_conversations|Reported conversations|number'     => 'page_messages_reported_conversations_unique',
    ];

    private const REACTION_LABELS = [
        'like' => 'Like', 'love' => 'Love', 'wow' => 'Wow',
        'haha' => 'Haha', 'sorry' => 'Sad', 'anger' => 'Angry',
    ];

    /**
     * @param  array<string,int>     $values
     * @param  array<string,string>  $labels
     * @return array<int, array{label:string,value:int}>
     */
    private function labelledRows(array $values, array $labels): array
    {
        $rows = [];
        foreach ($values as $key => $value) {
            $rows[] = ['label' => $labels[$key] ?? ucfirst((string) $key), 'value' => (int) $value];
        }

        usort($rows, fn ($a, $b) => $b['value'] <=> $a['value']);

        return $rows;
    }

    /**
     * Page-level metrics that exist in Graph v22, mapped to our local keys.
     *
     * Meta retires these between versions without notice — page_impressions,
     * page_impressions_unique, page_fans and page_content_activity were all
     * removed by v22. Because the API rejects the WHOLE request when a single
     * metric is invalid, pageInsightMetrics() degrades to per-metric requests
     * rather than losing everything to one bad name.
     */
    private const PAGE_INSIGHT_METRICS = [
        // "Views" replaced impressions in Graph; unique viewers is the reach figure.
        'impressions'   => 'page_media_view',
        'reach'         => 'page_total_media_view_unique',
        'engagement'    => 'page_post_engagements',
        'profile_views' => 'page_views_total',
    ];

    /**
     * Fetch page insights, surviving individually invalid metric names.
     *
     * @param  array<int,string>  $metrics
     * @return array<int, array<string,mixed>>  Meta's `data` entries
     */
    private function pageInsightMetrics(string $pageId, string $token, array $metrics, \DateTimeInterface $from, \DateTimeInterface $to): array
    {
        $query = [
            'period'       => 'day',
            'since'        => $from->format('Y-m-d'),
            'until'        => $to->format('Y-m-d'),
            'access_token' => $token,
        ];

        $resp = Http::get($this->graphUrl("/{$pageId}/insights"), ['metric' => implode(',', $metrics)] + $query);

        if ($resp->successful()) {
            return $resp->json('data') ?? [];
        }

        // One invalid name poisons the batch — retry each on its own and keep
        // whatever the current Graph version still serves.
        if (count($metrics) === 1) {
            return [];
        }

        $data = [];
        foreach ($metrics as $metric) {
            $single = Http::get($this->graphUrl("/{$pageId}/insights"), ['metric' => $metric] + $query);
            if ($single->successful()) {
                $data = array_merge($data, $single->json('data') ?? []);
            }
        }

        return $data;
    }

    /**
     * Re-derive Page tokens from the stored user token and persist them.
     *
     * Returns the selected Page with a working token, or null when the user
     * token is dead too — in which case the connection genuinely needs
     * reconnecting, and the caller's guard will say exactly that.
     *
     * @return array<string,mixed>|null
     */
    private function rediscoverPages(Integration $integration): ?array
    {
        if (! $integration->access_token) {
            return null;
        }

        $systemUser = data_get($integration->additional_settings, 'login') === 'system_user';

        try {
            $pages = $systemUser
                ? MetaSystemUser::pages($this->graphUrl(), (string) $integration->access_token)
                : $this->discoverPages($integration->access_token);
        } catch (\Throwable) {
            return null;
        }

        // A system-user card holds only its own Page: the token reaches every
        // Page ever shared, including ones the user chose not to add.
        if ($systemUser) {
            $selected = (string) data_get($integration->additional_settings, 'selected_page_id', '');
            $pages = array_values(array_filter($pages, fn (array $p) => $p['id'] === $selected));
        }

        if ($pages === []) {
            return null;
        }

        $settings   = $integration->additional_settings ?? [];
        $selectedId = $settings['selected_page_id'] ?? null;

        // MERGE, never replace. Each authorization can grant a different subset
        // of Pages, so overwriting would silently drop Pages this connection
        // still knows about — and their stored tokens with them.
        $merged = [];
        foreach ([...($settings['pages'] ?? []), ...$pages] as $entry) {
            if (! empty($entry['id'])) {
                $merged[$entry['id']] = $entry;
            }
        }

        $settings['pages'] = array_values($merged);

        $integration->additional_settings = $settings;
        $integration->save();

        // Only ever return THIS connection's Page. Falling back to another Page
        // would show someone else's numbers under this connection's name — a
        // silent wrong answer, far worse than reporting that it needs
        // reconnecting so the user can re-grant this Page.
        return $selectedId === null ? null : ($merged[$selectedId] ?? null);
    }

    /**
     * Return the list of Pages the user granted, each as
     * ['id' => ..., 'name' => ..., 'access_token' => ..., 'picture' => ...].
     *
     * BOTH sources are merged (and deduped by Page id):
     *   1. The classic `/me/accounts` edge — returns "Classic" Pages.
     *   2. The token's `granular_scopes` — under Meta's "New Pages Experience"
     *      (NPE), selected Pages often DON'T appear in `/me/accounts`; the grant
     *      lives only in granular_scopes. We resolve those Page IDs and fetch
     *      each Page's token directly.
     *
     * Merging is essential: if a user selects a mix of Classic + NPE Pages,
     * `/me/accounts` is non-empty (it has the Classic one), so treating the two
     * sources as either/or would silently drop every NPE Page the user picked.
     */
    private function discoverPages(string $userToken): array
    {
        $pages = [];

        // Source 1: classic /me/accounts edge (paginated — default 25 per page).
        $url = $this->graphUrl('/me/accounts');
        $query = [
            'fields' => 'id,name,access_token,picture',
            'access_token' => $userToken,
            'limit' => 100,
        ];
        while ($url) {
            $resp = Http::get($url, $query)->json();
            foreach (($resp['data'] ?? []) as $page) {
                $id = (string) ($page['id'] ?? '');
                if ($id !== '') {
                    $pages[$id] = $page;
                }
            }
            // Follow pagination; the `next` URL already carries all params.
            $url = $resp['paging']['next'] ?? null;
            $query = [];
        }

        // Source 2: New Pages Experience — resolve granted Page IDs from the token.
        foreach ($this->grantedPageIds($userToken) as $pageId) {
            if (isset($pages[$pageId])) {
                continue; // already discovered via /me/accounts
            }

            $page = Http::get($this->graphUrl("/{$pageId}"), [
                'fields' => 'id,name,access_token,picture',
                'access_token' => $userToken,
            ])->json();

            if (! empty($page['access_token'])) {
                $pages[(string) $page['id']] = $page;
            }
        }

        return array_values($pages);
    }

    /**
     * Pull the Page IDs the user granted from the access token's granular_scopes
     * (returned by the debug_token endpoint, authenticated with an app token).
     */
    private function grantedPageIds(string $userToken): array
    {
        $appId = $this->clientId();
        $appSecret = $this->clientSecret();

        $debug = Http::get($this->graphUrl('/debug_token'), [
            'input_token' => $userToken,
            'access_token' => $appId.'|'.$appSecret,
        ])->json();

        $ids = [];
        foreach (($debug['data']['granular_scopes'] ?? []) as $scope) {
            foreach (($scope['target_ids'] ?? []) as $targetId) {
                $ids[$targetId] = true; // dedupe across scopes
            }
        }

        return array_keys($ids);
    }

    public function refreshToken(Integration $integration): Integration
    {
        // System-user tokens never expire and can't be exchanged.
        if (data_get($integration->additional_settings, 'login') === 'system_user') {
            return $integration;
        }

        // Exchange current token for a new 60-day long-lived token
        $resp = Http::get($this->graphUrl('/oauth/access_token'), [
            'grant_type' => 'fb_exchange_token',
            'client_id' => $this->clientId(),
            'client_secret' => $this->clientSecret(),
            'fb_exchange_token' => $integration->access_token,
        ])->throw()->json();

        $newToken = $resp['access_token'];

        // Re-fetch page tokens with the new user token
        $settings = $integration->additional_settings ?? [];
        $settings['pages'] = $this->discoverPages($newToken);
        $settings['selected_page_id'] ??= $settings['pages'][0]['id'] ?? null;

        $integration->access_token = $newToken;
        $integration->token_expiration = isset($resp['expires_in'])
            ? now()->addSeconds($resp['expires_in'])->toDateTimeString()
            : null;
        $integration->additional_settings = $settings;
        $integration->save();

        return $integration;
    }

    protected function clientId(): ?string
    {
        return config('services.facebook.client_id');
    }

    protected function clientSecret(): ?string
    {
        return config('services.facebook.client_secret');
    }

    protected function graphVersionConfig(): string
    {
        return config('services.facebook.graph_version', 'v22.0');
    }

    private function selectedPage(array $settings): ?array
    {
        $pages = $settings['pages'] ?? [];
        $selectedPageId = $settings['selected_page_id'] ?? null;

        if (! $selectedPageId) {
            return $pages[0] ?? null;
        }

        return collect($pages)->first(
            fn (array $page) => (string) ($page['id'] ?? '') === (string) $selectedPageId
        );
    }

    private function pageForPost(array $settings, string $releaseId): ?array
    {
        $pageId = str_contains($releaseId, '_') ? str($releaseId)->before('_')->toString() : null;
        if (! $pageId) {
            return null;
        }

        return collect($settings['pages'] ?? [])->first(
            fn (array $page) => (string) ($page['id'] ?? '') === $pageId
        );
    }

    private function pagePicture(?array $page): ?string
    {
        return data_get($page, 'picture.data.url')
            ?: (is_string($page['picture'] ?? null) ? $page['picture'] : null);
    }

    private function insightValue(array $data, string $metric): int
    {
        $item = collect($data)->firstWhere('name', $metric);
        $value = data_get($item, 'values.0.value', data_get($item, 'total_value.value', 0));

        return is_numeric($value) ? (int) $value : 0;
    }

    private function authUrl(): string
    {
        return 'https://www.facebook.com/'.$this->graphVersion().'/dialog/oauth';
    }

    private function graphUrl(string $path = ''): string
    {
        return 'https://graph.facebook.com/'.$this->graphVersion().$path;
    }

    private function graphVersion(): string
    {
        $version = (string) $this->graphVersionConfig();

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
