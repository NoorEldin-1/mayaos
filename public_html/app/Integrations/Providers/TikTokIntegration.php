<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Integrations\Contracts\VerifiesPublish;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Intervention\Image\Drivers\Gd\Driver;
use Intervention\Image\ImageManager;

class TikTokIntegration extends AbstractIntegration implements VerifiesPublish
{
    private const AUTH_URL  = 'https://www.tiktok.com/v2/auth/authorize/';
    private const TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
    private const USER_URL  = 'https://open.tiktokapis.com/v2/user/info/';
    private const POST_URL  = 'https://open.tiktokapis.com/v2/post/publish/video/init/';
    private const PHOTO_URL  = 'https://open.tiktokapis.com/v2/post/publish/content/init/';
    private const STATUS_URL = 'https://open.tiktokapis.com/v2/post/publish/status/fetch/';
    private const CREATOR_INFO_URL = 'https://open.tiktokapis.com/v2/post/publish/creator_info/query/';

    private const IMAGE_EXTS = ['.apng', '.png', '.avif', '.gif', '.jpg', '.jpeg', '.jfif', '.pjpeg', '.pjp', '.png', '.svg', '.webp', '.bmp', '.ico', '.cur', '.tif', '.tiff']
;

    public function identifier(): string { return 'tiktok'; }
    public function name(): string { return 'TikTok'; }

    protected function clientId(): ?string
    {
        return config('services.tiktok.client_id');
    }

    protected function clientSecret(): ?string
    {
        return config('services.tiktok.client_secret');
    }

    protected function oauthScopes(): string
    {
        return 'user.info.basic,video.publish';
    }

    protected function oauthStateKey(): string
    {
        return 'tiktok_csrf_state';
    }

    /** Fields required to identify a connection after OAuth has completed. */
    protected function userInfoFields(): string
    {
        return 'open_id,union_id,avatar_url,display_name';
    }

    protected function callbackUrl(): string
    {
        return config('app.url') . '/integrations/callback/oauth';
    }

    public function redirectUrl(): string
    {
        $csrfState = bin2hex(random_bytes(16));
        Session::put($this->oauthStateKey(), $csrfState);

        return self::AUTH_URL . '?' . http_build_query([
            'client_key'    => $this->clientId(),
            'scope'         => $this->oauthScopes(),
            'response_type' => 'code',
            'redirect_uri'  => $this->callbackUrl(),
            'state'         => $csrfState,
        ]);
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull($this->oauthStateKey());
        if (! $expected || ! isset($params['state']) || ! hash_equals($expected, (string) $params['state'])) {
            throw new \RuntimeException('Invalid OAuth state. Please try connecting again.');
        }

        $tokenResp = Http::asForm()
            ->post(self::TOKEN_URL, [
                'client_key'    => $this->clientId(),
                'client_secret' => $this->clientSecret(),
                'code'          => $params['code'],
                'grant_type'    => 'authorization_code',
                'redirect_uri'  => $this->callbackUrl(),
            ])
            ->throw()
            ->json();

        $data = $tokenResp['data'] ?? $tokenResp;

        $userResp = Http::withToken($data['access_token'])
            ->get(self::USER_URL, ['fields' => $this->userInfoFields()])
            ->throw()
            ->json();

        $user = $userResp['data']['user'] ?? [];

        return [
            'name'                => $user['display_name'] ?? '',
            'username'            => $user['username'] ?? $user['display_name'] ?? $user['open_id'] ?? '',
            'profile_picture'     => $user['avatar_url'] ?? null,
            'provider_identifier' => $user['open_id'] ?? '',
            'access_token'        => $data['access_token'],
            'refresh_token'       => $data['refresh_token'] ?? null,
            'token_expiration'    => isset($data['expires_in'])
                ? now()->addSeconds($data['expires_in'])->toDateTimeString()
                : null,
            'refresh_token_expiration' => isset($data['refresh_expires_in'])
                ? now()->addSeconds($data['refresh_expires_in'])->toDateTimeString()
                : null,
        ];
    }

    /** Every user field TikTok serves for user.info.basic + profile + stats. */
    private const VIDEO_LIST_URL = 'https://open.tiktokapis.com/v2/video/list/';

    private const INSIGHTS_USER_FIELDS = 'open_id,union_id,avatar_url,avatar_url_100,avatar_large_url,display_name,'
        .'bio_description,profile_deep_link,profile_web_link,is_verified,username,'
        .'follower_count,following_count,likes_count,video_count';

    /**
     * Whether per-video metrics are fetched. Needs the video.list scope, which
     * is off until TikTok approves it (TIKTOK_INSIGHTS_VIDEO_LIST=true).
     */
    protected function videoListEnabled(): bool
    {
        return false;
    }

    /** Lifetime counters TikTok reports; snapshotted daily for growth trends. */
    public function insightsCounters(): array
    {
        return [
            'followers' => 'Followers',
            'following' => 'Following',
            'likes'     => 'Total likes',
            'videos'    => 'Videos',
        ];
    }

    /**
     * TikTok page insights: everything the creator's profile exposes under
     * user.info.basic / user.info.profile / user.info.stats, ratios derived
     * from those counters, and this account's publishing activity through
     * Kha Marketing. Growth over the selected period is computed by
     * PageInsightsService from the daily counter snapshots.
     *
     * Not available with these scopes: per-video views/likes/comments/shares
     * (video.list), and reach, profile views, audience demographics or daily
     * analytics (TikTok exposes those only to Business accounts via the
     * TikTok API for Business).
     */
    public function fetchPageInsights(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        if (! $integration->access_token || ! $integration->provider_identifier) {
            return null;
        }

        $profileResponse = Http::withToken($integration->access_token)->get(self::USER_URL, [
            'fields' => self::INSIGHTS_USER_FIELDS,
        ]);
        $this->guardInsightsResponse($profileResponse, 'TikTok');

        if ($profileResponse->failed()) {
            return null;
        }

        $profile   = $profileResponse->json('data.user', []);
        $followers = (int) ($profile['follower_count'] ?? 0);
        $following = (int) ($profile['following_count'] ?? 0);
        $likes     = (int) ($profile['likes_count'] ?? 0);
        $videos    = (int) ($profile['video_count'] ?? 0);

        $ratio = fn (int $a, int $b): float => $b > 0 ? round($a / $b, 2) : 0.0;

        $profileLink = ($profile['profile_web_link'] ?? '') ?: ($profile['profile_deep_link'] ?? '');
        $profileDetails = [
            ['Display name', (string) (($profile['display_name'] ?? '') ?: 'Not provided')],
            ['Username', ! empty($profile['username']) ? '@'.$profile['username'] : 'Not provided'],
            ['Verified account', ! empty($profile['is_verified']) ? 'Yes' : 'No'],
            ['Bio', (string) (($profile['bio_description'] ?? '') ?: 'No bio')],
        ];
        if ($profileLink !== '') {
            $profileDetails[] = ['Profile link', (string) $profileLink];
        }

        $activity = $this->publishingActivity($integration, $from, $to);
        $video    = $this->videoMetrics($integration->access_token, $videos);

        return [
            'totals' => [
                'followers'     => $followers,
                'reach'         => 0,
                'impressions'   => 0,
                'engagement'    => 0,
                'profile_views' => 0,
            ],
            'counters' => [
                'followers' => $followers,
                'following' => $following,
                'likes'     => $likes,
                'videos'    => $videos,
            ],
            'daily' => [],
            'note' => 'TikTok shares lifetime profile counters (followers, following, total likes, videos). '
                .'Growth is measured from the daily snapshots Kha Marketing takes, starting the day the account was connected. '
                .($this->videoListEnabled() && $video['extra']
                    ? 'Video metrics cover your public videos. Profile views, reach and audience demographics are not available from TikTok for this connection.'
                    : 'Video views, comments, shares, profile views, reach and audience demographics are not available from TikTok for this connection.'),
            'extra' => [
                ['key' => 'likes_per_video', 'label' => 'Avg. likes per video', 'value' => $ratio($likes, $videos), 'format' => 'decimal'],
                ['key' => 'likes_per_follower', 'label' => 'Likes per follower', 'value' => $ratio($likes, $followers), 'format' => 'decimal'],
                ['key' => 'follower_following_ratio', 'label' => 'Followers / following', 'value' => $ratio($followers, $following), 'format' => 'decimal'],
                ['key' => 'kha_published', 'label' => 'Published via Kha (period)', 'value' => $activity['published'], 'format' => 'number'],
                ['key' => 'kha_failed', 'label' => 'Failed via Kha (period)', 'value' => $activity['failed'], 'format' => 'number'],
                ['key' => 'kha_scheduled', 'label' => 'Scheduled (upcoming)', 'value' => $activity['scheduled'], 'format' => 'number'],
                ['key' => 'kha_success_rate', 'label' => 'Publish success rate', 'value' => $activity['success_rate'], 'format' => 'percent'],
                ...$video['extra'],
            ],
            'breakdowns' => [
                [
                    'key' => 'tiktok_profile',
                    'label' => 'TikTok profile',
                    'type' => 'table',
                    'columns' => ['Profile detail', 'Value'],
                    'records' => $profileDetails,
                ],
                [
                    'key' => 'kha_tiktok_posts',
                    'label' => 'Posts sent through Kha Marketing (period)',
                    'type' => 'table',
                    'columns' => ['Post', 'Date', 'Status'],
                    'records' => $activity['posts'],
                ],
                ...$video['breakdowns'],
            ],
        ];
    }

    /**
     * Per-video metrics from video.list: views, likes, comments, shares,
     * engagement, duration and the top-videos table. Empty when the scope is
     * not enabled, or when the connection was authorized without it.
     *
     * @return array{extra: array<int,array<string,mixed>>, breakdowns: array<int,array<string,mixed>>}
     */
    private function videoMetrics(string $token, int $totalVideos): array
    {
        if (! $this->videoListEnabled()) {
            return ['extra' => [], 'breakdowns' => []];
        }

        try {
            $videos = $this->recentPublicVideos($token);
        } catch (\App\Integrations\Support\InsightsUnavailable $e) {
            // A throttle should surface; a missing scope (account connected
            // before video.list was enabled) just leaves the video cards out.
            if ($e->reason === \App\Integrations\Support\InsightsUnavailable::THROTTLED) {
                throw $e;
            }

            return ['extra' => [], 'breakdowns' => []];
        }

        $counts = ['views' => 0, 'likes' => 0, 'comments' => 0, 'shares' => 0, 'duration' => 0];
        foreach ($videos['items'] as $v) {
            $counts['views']    += (int) ($v['view_count'] ?? 0);
            $counts['likes']    += (int) ($v['like_count'] ?? 0);
            $counts['comments'] += (int) ($v['comment_count'] ?? 0);
            $counts['shares']   += (int) ($v['share_count'] ?? 0);
            $counts['duration'] += (int) ($v['duration'] ?? 0);
        }

        $examined   = count($videos['items']);
        $engagement = $counts['likes'] + $counts['comments'] + $counts['shares'];
        $avg        = fn (int $n): float => $examined ? round($n / $examined, 1) : 0.0;

        return [
            'extra' => [
                ['key' => 'videos_analysed', 'label' => 'Videos analysed', 'value' => $examined, 'format' => 'number'],
                ['key' => 'video_views', 'label' => 'Public-video views', 'value' => $counts['views'], 'format' => 'number'],
                ['key' => 'video_likes', 'label' => 'Public-video likes', 'value' => $counts['likes'], 'format' => 'number'],
                ['key' => 'video_comments', 'label' => 'Public-video comments', 'value' => $counts['comments'], 'format' => 'number'],
                ['key' => 'video_shares', 'label' => 'Public-video shares', 'value' => $counts['shares'], 'format' => 'number'],
                ['key' => 'video_engagement', 'label' => 'Public-video engagement', 'value' => $engagement, 'format' => 'number'],
                ['key' => 'engagement_rate', 'label' => 'Engagement rate (per view)', 'value' => $counts['views'] ? round($engagement * 100 / $counts['views'], 2) : 0, 'format' => 'percent'],
                ['key' => 'avg_views_per_video', 'label' => 'Avg. views per video', 'value' => $avg($counts['views']), 'format' => 'decimal'],
                ['key' => 'avg_comments_per_video', 'label' => 'Avg. comments per video', 'value' => $avg($counts['comments']), 'format' => 'decimal'],
                ['key' => 'avg_shares_per_video', 'label' => 'Avg. shares per video', 'value' => $avg($counts['shares']), 'format' => 'decimal'],
                ['key' => 'average_video_duration', 'label' => 'Average video duration', 'value' => $examined ? (int) round($counts['duration'] / $examined) : 0, 'format' => 'duration_sec'],
            ],
            'breakdowns' => [[
                'key' => 'top_videos',
                'label' => 'Top public videos by views'.($videos['truncated'] ? " (latest {$examined} of {$totalVideos})" : ''),
                'type' => 'table',
                'columns' => ['Video', 'Posted', 'Views', 'Likes', 'Comments', 'Shares', 'Duration'],
                'records' => collect($videos['items'])
                    ->sortByDesc(fn (array $v) => (int) ($v['view_count'] ?? 0))
                    ->take(20)
                    ->map(fn (array $v) => [
                        (string) (($v['title'] ?? '') ?: ($v['video_description'] ?? '') ?: ($v['id'] ?? 'Untitled video')),
                        isset($v['create_time']) ? gmdate('Y-m-d', (int) $v['create_time']) : '—',
                        (int) ($v['view_count'] ?? 0),
                        (int) ($v['like_count'] ?? 0),
                        (int) ($v['comment_count'] ?? 0),
                        (int) ($v['share_count'] ?? 0),
                        $this->videoDurationLabel((int) ($v['duration'] ?? 0)),
                    ])
                    ->values()
                    ->all(),
            ]],
        ];
    }

    /** @return array{items: array<int,array<string,mixed>>, truncated: bool} */
    private function recentPublicVideos(string $token): array
    {
        $videos = [];
        $cursor = null;
        $hasMore = true;
        $pages = 0;
        $fields = 'id,create_time,cover_image_url,share_url,video_description,duration,height,width,title,embed_html,embed_link,like_count,comment_count,share_count,view_count';

        // The endpoint returns at most 20 records per call. Ten pages gives a
        // useful 200-video analysis while respecting the shared API quota.
        while ($hasMore && $pages < 10) {
            $body = ['max_count' => 20];
            if ($cursor !== null) {
                $body['cursor'] = $cursor;
            }

            $response = Http::withToken($token)
                ->asJson()
                ->post(self::VIDEO_LIST_URL.'?'.http_build_query(['fields' => $fields]), $body);
            $this->guardInsightsResponse($response, 'TikTok');

            if ($response->failed()) {
                break;
            }

            $data = $response->json('data', []);
            $batch = $data['videos'] ?? [];
            if (! is_array($batch)) {
                break;
            }

            foreach ($batch as $video) {
                if (is_array($video)) {
                    $videos[] = $video;
                }
            }

            $hasMore = (bool) ($data['has_more'] ?? false);
            $nextCursor = $data['cursor'] ?? null;
            if (! $hasMore || $nextCursor === null || $nextCursor === $cursor) {
                break;
            }

            $cursor = $nextCursor;
            $pages++;
        }

        return ['items' => $videos, 'truncated' => $hasMore];
    }

    private function videoDurationLabel(int $seconds): string
    {
        return $seconds >= 60
            ? intdiv($seconds, 60).':'.str_pad((string) ($seconds % 60), 2, '0', STR_PAD_LEFT)
            : $seconds.'s';
    }


    /**
     * This TikTok account's posts through Kha Marketing: every posting
     * connection in the organization that targets the same TikTok account.
     *
     * @return array{published:int, failed:int, scheduled:int, success_rate:float, posts:array<int,array<int,string>>}
     */
    private function publishingActivity(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): array
    {
        $postingIds = Integration::withTrashed()
            ->where('organization_id', $integration->organization_id)
            ->where('identifier', 'tiktok')
            ->where('provider_identifier', $integration->provider_identifier)
            ->pluck('id');

        if ($postingIds->isEmpty()) {
            return ['published' => 0, 'failed' => 0, 'scheduled' => 0, 'success_rate' => 0.0, 'posts' => []];
        }

        $inWindow = \App\Models\Post::whereIn('integration_id', $postingIds)
            ->whereBetween('published_at', [$from, $to])
            ->whereIn('state', [\App\Enums\PostState::PUBLISHED, \App\Enums\PostState::ERROR])
            ->orderByDesc('published_at')
            ->get(['id', 'content', 'state', 'published_at']);

        $published = $inWindow->where('state', \App\Enums\PostState::PUBLISHED)->count();
        $failed    = $inWindow->where('state', \App\Enums\PostState::ERROR)->count();
        $scheduled = \App\Models\Post::whereIn('integration_id', $postingIds)
            ->where('state', \App\Enums\PostState::QUEUE)
            ->where('published_at', '>', now())
            ->count();

        return [
            'published'    => $published,
            'failed'       => $failed,
            'scheduled'    => $scheduled,
            'success_rate' => ($published + $failed) > 0 ? round($published * 100 / ($published + $failed), 1) : 0.0,
            'posts'        => $inWindow->take(20)->map(fn ($post) => [
                Str::limit(trim(strip_tags((string) $post->content)) ?: '(no caption)', 80),
                $post->published_at?->format('Y-m-d H:i').' UTC',
                $post->state === \App\Enums\PostState::PUBLISHED ? 'Published' : 'Failed',
            ])->values()->all(),
        ];
    }

    /**
     * Query the creator's current posting capabilities.
     *
     * TikTok's Content Posting API guidelines require this to be called before
     * a post UI is shown: the privacy options offered to the user must come
     * from `privacy_level_options`, and the duet/stitch/comment switches must
     * respect the creator's account-level settings rather than being assumed.
     */
    public function creatorInfo(Integration $integration): array
    {
        $response = Http::withToken($integration->access_token)
            // TikTok requires an explicit JSON content type; an empty object is
            // the documented body for this endpoint.
            ->withBody('{}', 'application/json')
            ->post(self::CREATOR_INFO_URL);

        // TikTok's guidelines require stopping the post and telling the creator
        // to try later when the account can't post right now.
        $code = $response->json('error.code');
        $blocked = [
            'spam_risk_too_many_posts'           => 'This TikTok account has reached its daily posting limit. Please try again later.',
            'spam_risk_user_banned_from_posting' => 'This TikTok account is currently not allowed to post. Please try again later.',
            'reached_active_user_cap'            => 'TikTok posting is temporarily unavailable for this app. Please try again later.',
        ];
        if (isset($blocked[$code])) {
            throw new \RuntimeException($blocked[$code]);
        }

        $data = $response->throw()->json('data', []);

        return [
            'creator_nickname'      => $data['creator_nickname']      ?? '',
            'creator_username'      => $data['creator_username']      ?? '',
            'creator_avatar_url'    => $data['creator_avatar_url']    ?? null,
            'privacy_level_options' => $data['privacy_level_options'] ?? [],
            'comment_disabled'      => (bool) ($data['comment_disabled'] ?? false),
            'duet_disabled'         => (bool) ($data['duet_disabled']    ?? false),
            'stitch_disabled'       => (bool) ($data['stitch_disabled']  ?? false),
            'max_video_post_duration_sec' => $data['max_video_post_duration_sec'] ?? null,
        ];
    }

    /**
     * Build the `post_info` block shared by video and photo posts from the
     * options the creator picked in the composer. Falls back to the configured
     * privacy level (SELF_ONLY while the app is unaudited) when a post carries
     * no explicit selection — e.g. posts created before this UI existed, or by
     * the automated strategy/campaign runners.
     */
    private function postInfo(array $settings, string $title, ?string $description = null): array
    {
        // Treat an unset *or* blank selection as "not chosen" — a blank would
        // otherwise be sent verbatim and rejected by TikTok.
        $privacy = ! empty($settings['privacy_level'])
            ? $settings['privacy_level']
            : config('services.tiktok.privacy_level', 'SELF_ONLY');

        // TikTok rejects branded content posted privately; surface the reason
        // here rather than letting the API return an opaque error.
        $brandedContent = (bool) ($settings['brand_content_toggle'] ?? false);
        if ($brandedContent && $privacy === 'SELF_ONLY') {
            throw new \RuntimeException(
                'TikTok does not allow branded content to be posted with "Only you" visibility. '
                . 'Choose a different audience or turn off the branded-content disclosure.'
            );
        }

        $info = [
            'title'                => $title,
            'privacy_level'        => $privacy,
            // Creator-selected; the composer disables any switch the creator's
            // account settings already forbid.
            'disable_comment'      => (bool) ($settings['disable_comment'] ?? false),
            'disable_duet'         => (bool) ($settings['disable_duet']    ?? false),
            'disable_stitch'       => (bool) ($settings['disable_stitch']  ?? false),
            // Commercial content disclosure ("Your brand" / "Branded content").
            'brand_organic_toggle' => (bool) ($settings['brand_organic_toggle'] ?? false),
            'brand_content_toggle' => $brandedContent,
        ];

        if ($description !== null) {
            $info['description'] = $description;
        }

        return $info;
    }

    /**
     * Per-post TikTok options chosen in the composer, if any.
     */
    private function settings(array $postData): array
    {
        $settings = $postData['settings'] ?? [];

        return is_array($settings['tiktok'] ?? null) ? $settings['tiktok'] : [];
    }

    public function publish(Integration $integration, array $postData): array
    {
        // TikTok accepts either a video OR a photo carousel in a single post —
        // never both. The scheduled-post job passes attachments under `media`.
        $media  = $postData['media'] ?? [];
        $video  = $this->findVideo($media);
        $images = $this->collectImages($media);

        $hasVideo  = $video !== null || ! empty($postData['video_url']);
        $hasImages = ! empty($images);

        if (! $hasVideo && ! $hasImages) {
            throw new \RuntimeException('TikTok requires a video or at least one image to publish.');
        }

        // Single media type → one post.
        if ($hasVideo && ! $hasImages) {
            return $this->publishVideo($integration, $postData, $video);
        }
        if ($hasImages && ! $hasVideo) {
            return $this->publishPhotos($integration, $postData, $images);
        }

        // Both present → TikTok can't combine them, so create two posts:
        // the video post first (primary), then a separate photo carousel.
        $videoResult = $this->publishVideo($integration, $postData, $video);

        try {
            $photoResult = $this->publishPhotos($integration, $postData, $images);
        } catch (\Throwable $e) {
            // The video already posted successfully; surface the partial failure
            // clearly rather than hiding it or rolling back the live video.
            throw new \RuntimeException(
                'TikTok video posted, but the photo post failed: ' . $e->getMessage()
            );
        }

        return [
            'id'     => $videoResult['id'],
            'url'    => $videoResult['url'],
            'extra'  => ['photo_publish_id' => $photoResult['id']],
            'verify' => array_merge($videoResult['verify'], $photoResult['verify']),
        ];
    }

    private function publishVideo(Integration $integration, array $postData, ?array $video): array
    {
        // Backward-compat: an explicit video_url/video_size may also be passed.
        $videoUrl  = $video['url'] ?? ($postData['video_url'] ?? null);
        $videoSize = (int) ($postData['video_size'] ?? 0);

        if (! $videoUrl) {
            throw new \RuntimeException('TikTok requires a video. Attach an .mp4 (or other supported video) to this post before publishing.');
        }

        // Determine the video byte size — from local storage when the URL maps
        // to the public disk, otherwise via a HEAD request.
        if ($videoSize <= 0) {
            $videoSize = $this->resolveVideoSize($video, $videoUrl);
        }

        if ($videoSize <= 0) {
            throw new \RuntimeException(
                'Could not determine the video size for TikTok upload. Re-upload the video and try again.'
            );
        }

        $resp = Http::withToken($integration->access_token)
            ->post(self::POST_URL, [
                'post_info' => $this->postInfo(
                    $this->settings($postData),
                    mb_substr($postData['content'] ?? '', 0, 150),
                ),
                'source_info' => [
                    'source'            => 'PULL_FROM_URL',
                    'video_url'         => $videoUrl,
                    'video_size'        => $videoSize,
                    'chunk_size'        => $videoSize,
                    'total_chunk_count' => 1,
                ],
            ])
            ->throw()
            ->json();

        $publishId = $resp['data']['publish_id'] ?? '';
        $confirmed = $this->awaitPublish($integration, $publishId);

        return [
            'id'     => $publishId,
            'url'    => 'https://tiktok.com',
            // Still processing when polling stopped — re-check it later.
            'verify' => $confirmed ? [] : [$publishId],
        ];
    }

    /**
     * Publish a photo post (1–35 images) via the content publish API.
     * Images are pulled from URL, so their domain must be verified with TikTok.
     */
    private function publishPhotos(Integration $integration, array $postData, array $images): array
    {
        $content = (string) ($postData['content'] ?? '');

        // TikTok rejects photos whose shorter side exceeds 1080px. Mirror
        // TikTok's own behaviour by downscaling oversized images to fit before
        // posting — leaving the stored originals (used by other platforms) untouched.
        $images = array_map(fn ($url) => $this->tiktokReadyImage($url), $images);

        $resp = Http::withToken($integration->access_token)
            ->post(self::PHOTO_URL, [
                // Photo posts accept neither duet nor stitch — those are video-only
                // interactions, so drop them rather than sending fields TikTok
                // will reject.
                'post_info' => array_diff_key(
                    $this->postInfo(
                        $this->settings($postData),
                        mb_substr($content, 0, 90),
                        mb_substr($content, 0, 4000),
                    ),
                    array_flip(['disable_duet', 'disable_stitch']),
                ) + [
                    // TikTok requires this field for photo posts; keep it off so
                    // no track is ever auto-assigned.
                    'auto_add_music' => false,
                ],
                'source_info' => [
                    'source'            => 'PULL_FROM_URL',
                    'photo_cover_index' => 0,
                    'photo_images'      => $images,
                ],
                'post_mode'  => 'DIRECT_POST',
                'media_type' => 'PHOTO',
            ])
            ->throw()
            ->json();

        $publishId = $resp['data']['publish_id'] ?? '';
        $confirmed = $this->awaitPublish($integration, $publishId);

        return [
            'id'     => $publishId,
            'url'    => 'https://tiktok.com',
            // Still processing when polling stopped — re-check it later.
            'verify' => $confirmed ? [] : [$publishId],
        ];
    }

    /**
     * Poll TikTok's publish status. The init call only *starts* the publish —
     * TikTok then asynchronously downloads and processes the media, which can
     * still fail (e.g. picture_size_check_failed). Throw with the real reason
     * so the post isn't falsely marked as published.
     *
     * Returns true once TikTok confirms, false if it is still processing when
     * the polling window closes — the caller then hands the id to
     * VerifyPublishedPostJob instead of assuming success.
     */
    private function awaitPublish(Integration $integration, string $publishId): bool
    {
        if ($publishId === '') {
            throw new \RuntimeException('TikTok did not return a publish id.');
        }

        // The scheduled-post job runs synchronously, so keep this bounded:
        // ~10 polls × 2s ≈ 20s. Most posts finish well within that.
        for ($attempt = 0; $attempt < 10; $attempt++) {
            $status = $this->publishStatus($integration, $publishId);

            if ($status['state'] === 'complete') {
                return true;
            }

            if ($status['state'] === 'failed') {
                throw new \RuntimeException('TikTok rejected the post: ' . $status['reason']);
            }

            sleep(2);
        }

        return false;
    }

    /**
     * One status check for a publish id (VerifiesPublish).
     *
     * @return array{state: 'complete'|'failed'|'processing', reason?: string}
     */
    public function publishStatus(Integration $integration, string $publishId): array
    {
        $data = Http::withToken($integration->access_token)
            ->post(self::STATUS_URL, ['publish_id' => $publishId])
            ->throw()
            ->json('data', []);

        return match ($data['status'] ?? '') {
            'PUBLISH_COMPLETE', 'SEND_TO_USER_INBOX' => ['state' => 'complete'],
            'FAILED' => ['state' => 'failed', 'reason' => (string) ($data['fail_reason'] ?? 'unknown reason')],
            default  => ['state' => 'processing'],
        };
    }

    /**
     * Pick the first video attachment from the post's media list.
     */
    private function findVideo(array $media): ?array
    {
        $videoExt = ['mp4', 'mov', 'webm', 'avi', 'wmv', 'flv', 'mpeg', 'mpg'];

        foreach ($media as $entry) {
            $ref = $entry['path'] ?? $entry['url'] ?? '';
            $ext = strtolower(pathinfo(parse_url((string) $ref, PHP_URL_PATH) ?: (string) $ref, PATHINFO_EXTENSION));

            if (! empty($entry['is_video']) || in_array($ext, $videoExt, true)) {
                return $entry;
            }
        }

        return null;
    }

    /**
     * Collect image URLs from the post's media list (videos excluded).
     */
    private function collectImages(array $media): array
    {
        $images = [];

        foreach ($media as $entry) {
            $url = $entry['url'] ?? null;
            if (! $url) {
                continue;
            }

            $ref = $entry['path'] ?? $url;
            $ext = strtolower(pathinfo(parse_url((string) $ref, PHP_URL_PATH) ?: (string) $ref, PATHINFO_EXTENSION));

            // IMAGE_EXTS entries carry a leading dot (e.g. ".jpg"); pathinfo
            // returns the bare extension, so normalise before comparing.
            if (in_array('.' . $ext, self::IMAGE_EXTS, true)) {
                $images[] = $url;
            }
        }

        // TikTok allows up to 35 images per photo post.
        return array_slice($images, 0, 35);
    }

    private const TIKTOK_MAX_SHORT_SIDE = 1080;
    private const TIKTOK_MAX_LONG_SIDE  = 2048;

    /**
     * Return a TikTok-safe image URL: if the (local) image's shorter side
     * exceeds 1080px, write a downscaled JPEG copy and return its URL;
     * otherwise return the original URL unchanged. Non-local URLs pass through.
     */
    private function tiktokReadyImage(string $url): string
    {
        $disk = Storage::disk('public');
        $path = $this->localPathFromUrl($url);

        if (! $path || ! $disk->exists($path)) {
            return $url;
        }

        $binary = $disk->get($path);
        $info   = @getimagesizefromstring($binary);
        if (! $info) {
            return $url;
        }

        [$w, $h] = $info;
        $short = min($w, $h);
        $long  = max($w, $h);

        // Never upscale; cap shorter side at 1080 and longer side at 2048.
        $factor = min(1, self::TIKTOK_MAX_SHORT_SIDE / $short, self::TIKTOK_MAX_LONG_SIDE / $long);
        if ($factor >= 1) {
            return $url;
        }

        $image = (new ImageManager(new Driver()))->read($binary);
        $image->resize((int) round($w * $factor), (int) round($h * $factor));

        $newPath = 'media/tiktok/' . Str::ulid() . '.jpg';
        $disk->put($newPath, (string) $image->toJpeg(self::JPEG_QUALITY));

        return $disk->url($newPath);
    }

    private const JPEG_QUALITY = 85;

    /**
     * Resolve the video size in bytes — prefer the local public-disk file,
     * fall back to a HEAD request against the URL.
     */
    private function resolveVideoSize(?array $video, string $videoUrl): int
    {
        $path = $video['path'] ?? $this->localPathFromUrl($videoUrl);

        if ($path && Storage::disk('public')->exists($path)) {
            return (int) Storage::disk('public')->size($path);
        }

        return $this->probeRemoteSize($videoUrl);
    }

    /**
     * Map a public-storage URL back to its disk path (null if it isn't one).
     */
    private function localPathFromUrl(string $url): ?string
    {
        $base = rtrim(Storage::disk('public')->url(''), '/');

        if (str_starts_with($url, $base)) {
            return ltrim(substr($url, strlen($base)), '/');
        }

        return null;
    }

    private function probeRemoteSize(string $url): int
    {
        try {
            $resp = Http::timeout(10)->head($url);
            $size = (int) ($resp->header('Content-Length') ?: 0);
            return $size > 0 ? $size : 0;
        } catch (\Throwable) {
            return 0;
        }
    }

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            return $integration;
        }

        $tokenResp = Http::asForm()->post(self::TOKEN_URL, [
            'client_key'    => $this->clientId(),
            'client_secret' => $this->clientSecret(),
            'grant_type'    => 'refresh_token',
            'refresh_token' => $integration->refresh_token,
        ])->throw()->json();

        $data = $tokenResp['data'] ?? $tokenResp;

        return tap($integration)->update([
            'access_token'     => $data['access_token'],
            'refresh_token'    => $data['refresh_token'] ?? $integration->refresh_token,
            'token_expiration' => isset($data['expires_in'])
                ? now()->addSeconds($data['expires_in'])->toDateTimeString()
                : null,
        ]);
    }

    public function pageInsightsRequirement(): ?string
    {
        return 'TikTok account insights need the user.info.profile and user.info.stats scopes, which require TikTok app review.';
    }
}
