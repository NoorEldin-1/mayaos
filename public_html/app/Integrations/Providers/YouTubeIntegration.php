<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class YouTubeIntegration extends AbstractIntegration
{
    private const AUTH_URL    = 'https://accounts.google.com/o/oauth2/v2/auth';
    private const TOKEN_URL   = 'https://oauth2.googleapis.com/token';
    private const CHANNEL_URL = 'https://www.googleapis.com/youtube/v3/channels';
    private const UPLOAD_URL  = 'https://www.googleapis.com/upload/youtube/v3/videos';
    private const REPORTS_URL = 'https://youtubeanalytics.googleapis.com/v2/reports';

    private const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'avi', 'webm', 'mpeg', 'mpg', 'wmv', 'flv'];
    private const VALID_PRIVACY    = ['public', 'unlisted', 'private'];

    public function identifier(): string { return 'youtube'; }
    public function name(): string { return 'YouTube'; }

    protected function callbackUrl(): string
    {
        // Session-based web route (matches the redirect URI registered in Google
        // Cloud Console). The OAuth callback is a browser redirect that carries a
        // session cookie, so it must NOT use the Sanctum-guarded /api route.
        return config('app.url') . '/integrations/callback/youtube';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('youtube_oauth_state', $state);

        return self::AUTH_URL . '?' . http_build_query([
            'client_id'             => config('services.youtube.client_id'),
            'redirect_uri'          => $this->callbackUrl(),
            'response_type'         => 'code',
            // yt-analytics.readonly powers the day-by-day Page Insights report.
            // Channels connected before it was added keep working — the insights
            // call falls back to lifetime totals when the scope is missing.
            'scope'                 => 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly',
            'access_type'           => 'offline',
            // 'consent' guarantees a refresh_token on first connect; otherwise Google
            // omits it for returning users. Trade-off: it re-shows the consent screen.
            'prompt'                 => 'consent',
            'include_granted_scopes' => 'true',
            'state'                  => $state,
        ]);
    }

    public function handleCallback(array $params): array
    {
        // CSRF state check
        $expected = Session::pull('youtube_oauth_state');
        if (! $expected || $expected !== ($params['state'] ?? null)) {
            throw new \RuntimeException('Invalid OAuth state. Please try connecting again.');
        }

        $tokenResp = Http::asForm()->post(self::TOKEN_URL, [
            'code'          => $params['code'],
            'client_id'     => config('services.youtube.client_id'),
            'client_secret' => config('services.youtube.client_secret'),
            'redirect_uri'  => $this->callbackUrl(),
            'grant_type'    => 'authorization_code',
        ])->throw()->json();

        $channelResp = Http::withToken($tokenResp['access_token'])
            ->get(self::CHANNEL_URL, [
                'part' => 'snippet,contentDetails',
                'mine' => 'true',
            ])
            ->throw()
            ->json();

        $channel = $channelResp['items'][0] ?? null;

        if (! $channel) {
            throw new \RuntimeException('No YouTube channel found for this Google account. Make sure the account has a YouTube channel, then try again.');
        }

        $snippet = $channel['snippet'];

        return [
            'name'                => $snippet['title'],
            'username'            => $snippet['customUrl'] ?? $channel['id'],
            'profile_picture'     => $snippet['thumbnails']['default']['url'] ?? null,
            'provider_identifier' => $channel['id'],
            'access_token'        => $tokenResp['access_token'],
            'refresh_token'       => $tokenResp['refresh_token'] ?? null,
            'token_expiration'    => isset($tokenResp['expires_in'])
                ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                : null,
        ];
    }

    public function publish(Integration $integration, array $postData): array
    {
        // YouTube requires a video file; text-only posts are not supported.
        $video = $this->findVideo($postData['media'] ?? []);

        if (! $video) {
            throw new \RuntimeException('YouTube requires a video file. Attach an .mp4 (or other supported video) to this post before publishing.');
        }

        $bytes = $this->fetchBytes($video);
        if ($bytes === '' || $bytes === null) {
            throw new \RuntimeException('Could not read the video file for upload. Re-upload the video and try again.');
        }

        $content = (string) ($postData['content'] ?? '');
        $title   = $this->buildTitle($content);
        $privacy = $this->resolvePrivacy($postData, $integration);
        $mime    = $this->mimeFor($video);

        // Resumable upload — step 1: open a session with the video metadata.
        $init = Http::withToken($integration->access_token)
            ->withHeaders([
                'X-Upload-Content-Length' => (string) strlen($bytes),
                'X-Upload-Content-Type'   => $mime,
            ])
            ->post(self::UPLOAD_URL . '?uploadType=resumable&part=snippet,status', [
                'snippet' => [
                    'title'       => $title,
                    'description' => $this->sanitizeText($content, 5000),
                    'categoryId'  => '22', // People & Blogs — a safe generic default
                ],
                'status'  => [
                    'privacyStatus'           => $privacy,
                    'selfDeclaredMadeForKids' => false,
                ],
            ]);

        if ($init->failed()) {
            $this->throwFriendlyError($init);
        }

        $sessionUri = $init->header('Location');
        if (! $sessionUri) {
            throw new \RuntimeException('YouTube did not return an upload session. Please try again.');
        }

        // Resumable upload — step 2: send the bytes in a single PUT.
        $upload = Http::withToken($integration->access_token)
            ->timeout(600)
            ->withBody($bytes, $mime)
            ->put($sessionUri);

        if ($upload->failed()) {
            $this->throwFriendlyError($upload);
        }

        $videoId = $upload->json()['id'] ?? '';
        if (! $videoId) {
            throw new \RuntimeException('Upload completed but YouTube did not return a video id.');
        }

        return ['id' => $videoId, 'url' => 'https://youtu.be/' . $videoId];
    }

    public function supportsPageInsights(): bool
    {
        return true; // channel statistics are covered by the youtube.readonly scope we already request
    }

    public function pageInsightsRequirement(): ?string
    {
        return null;
    }

    /**
     * Channel insights, day by day, from the YouTube Analytics API.
     *
     * Absolute subscriber count comes from the Data API (Analytics only reports
     * gained/lost deltas). If the Analytics call is unavailable — the channel
     * was connected before yt-analytics.readonly was requested, or the API is
     * not enabled on the Cloud project — we degrade to lifetime totals with a
     * note rather than failing the whole panel.
     */
    public function fetchPageInsights(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        if (! $integration->access_token || ! $integration->provider_identifier) {
            return null;
        }

        $channel = Http::withToken($integration->access_token)
            ->get(self::CHANNEL_URL, [
                'part' => 'statistics',
                'id'   => $integration->provider_identifier,
            ]);

        $this->guardInsightsResponse($channel, 'YouTube');

        if ($channel->failed()) {
            return null;
        }

        $stats      = $channel->json('items.0.statistics') ?? [];
        $subscribers = (int) ($stats['subscriberCount'] ?? 0);

        $report = $this->analyticsReport(
            $integration->access_token,
            $from,
            $to,
            'views,estimatedMinutesWatched,likes,comments,shares,subscribersGained,subscribersLost',
        );

        if ($report === null) {
            return [
                'totals' => [
                    'followers'     => $subscribers,
                    'reach'         => 0,
                    'impressions'   => (int) ($stats['viewCount'] ?? 0),
                    'engagement'    => 0,
                    'profile_views' => 0,
                ],
                'daily' => [],
                'note'  => 'Showing lifetime channel totals — YouTube Analytics is not available for this connection yet. '
                    . 'Enable the YouTube Analytics API in Google Cloud, then disconnect and reconnect the channel to grant the analytics scope.',
            ];
        }

        $result = $this->mapAnalyticsReport($report, $subscribers);

        $result['extra']      = $this->analyticsExtras($integration->access_token, $from, $to);
        $result['breakdowns'] = $this->analyticsBreakdowns($integration->access_token, $from, $to);

        return $result;
    }

    /**
     * One YouTube Analytics query, returned as a decoded payload or null when
     * the metric group is unavailable for this channel or scope.
     *
     * @param  array<string,mixed>  $extra  extra query params (dimensions, sort, maxResults)
     * @return array<string,mixed>|null
     */
    private function analyticsReport(string $token, \DateTimeInterface $from, \DateTimeInterface $to, string $metrics, array $extra = ['dimensions' => 'day', 'sort' => 'day']): ?array
    {
        $resp = Http::withToken($token)->get(self::REPORTS_URL, [
            'ids'       => 'channel==MINE',
            'startDate' => $from->format('Y-m-d'),
            'endDate'   => $to->format('Y-m-d'),
            'metrics'   => $metrics,
        ] + $extra);

        return $resp->successful() ? ($resp->json() ?? []) : null;
    }

    /** Channel-wide scalars beyond the five shared KPIs. */
    private const EXTRA_METRICS = [
        'watch_time|Watch time|duration_min'                => 'estimatedMinutesWatched',
        'avg_view_duration|Avg. view duration|duration_sec' => 'averageViewDuration',
        'avg_view_percentage|Avg. % viewed|percent'         => 'averageViewPercentage',
        'likes|Likes|number'                                => 'likes',
        'dislikes|Dislikes|number'                          => 'dislikes',
        'comments|Comments|number'                          => 'comments',
        'shares|Shares|number'                              => 'shares',
        'subs_gained|Subscribers gained|number'             => 'subscribersGained',
        'subs_lost|Subscribers lost|number'                 => 'subscribersLost',
        'playlist_adds|Added to playlists|number'           => 'videosAddedToPlaylists',
        'card_impressions|Card impressions|number'          => 'cardImpressions',
        'card_click_rate|Card click rate|percent'           => 'cardClickRate',
        'engaged_views|Engaged views|number'                => 'engagedViews',
        'premium_views|Premium views|number'                => 'redViews',
        'premium_watch_time|Premium watch time|duration_min' => 'estimatedRedMinutesWatched',
        'playlist_starts|Playlist starts|number'            => 'playlistStarts',
        'views_per_playlist|Views per playlist start|decimal' => 'viewsPerPlaylistStart',
        'time_in_playlist|Avg. time in playlist|duration_min' => 'averageTimeInPlaylist',
    ];

    // Deliberately absent: annotationImpressions / annotationClicks /
    // annotationClickThroughRate / annotationCloses / annotationCloseRate. The
    // API still accepts them, but YouTube discontinued annotations in 2019, so
    // they are permanently zero — five tiles that can never carry information.

    /**
     * @return array<int, array<string,mixed>>
     */
    private function analyticsExtras(string $token, \DateTimeInterface $from, \DateTimeInterface $to): array
    {
        // One un-dimensioned query returns every scalar as a single row.
        $payload = $this->analyticsReport($token, $from, $to, implode(',', array_values(self::EXTRA_METRICS)), []);

        if ($payload === null) {
            return [];
        }

        $columns = $this->columnIndex($payload);
        $row     = $payload['rows'][0] ?? [];
        $extras  = [];

        foreach (self::EXTRA_METRICS as $spec => $metric) {
            [$key, $label, $format] = explode('|', $spec);
            $index = $columns[$metric] ?? null;
            if ($index === null) {
                continue;
            }

            $value = $row[$index] ?? 0;
            $extras[] = [
                'key'    => $key,
                'label'  => $label,
                'value'  => in_array($format, ['percent', 'decimal'], true)
                    ? round((float) $value, 1)
                    : (int) $value,
                'format' => $format,
            ];
        }

        return $extras;
    }

    /** dimension => [label, metric] for the ranked breakdown cards. */
    private const BREAKDOWNS = [
        'insightTrafficSourceType'   => ['Traffic sources', 'views'],
        'country'                    => ['Views by country', 'views'],
        'deviceType'                 => ['Views by device', 'views'],
        'operatingSystem'            => ['Views by operating system', 'views'],
        'insightPlaybackLocationType' => ['Playback location', 'views'],
    ];

    /**
     * @return array<int, array<string,mixed>>
     */
    private function analyticsBreakdowns(string $token, \DateTimeInterface $from, \DateTimeInterface $to): array
    {
        // Five independent dimension queries — issued together rather than in
        // series, which is five round trips of nothing but latency.
        $responses = Http::pool(fn ($pool) => array_map(
            fn (string $dimension) => $pool->as($dimension)
                ->withToken($token)
                ->get(self::REPORTS_URL, [
                    'ids'        => 'channel==MINE',
                    'startDate'  => $from->format('Y-m-d'),
                    'endDate'    => $to->format('Y-m-d'),
                    'metrics'    => self::BREAKDOWNS[$dimension][1],
                    'dimensions' => $dimension,
                    'sort'       => '-'.self::BREAKDOWNS[$dimension][1],
                    'maxResults' => 10,
                ]),
            array_keys(self::BREAKDOWNS),
        ));

        $breakdowns = [];

        foreach (self::BREAKDOWNS as $dimension => [$label, $metric]) {
            $resp = $responses[$dimension] ?? null;

            if (! $resp instanceof \Illuminate\Http\Client\Response || $resp->failed()) {
                continue;
            }

            $payload = $resp->json() ?? [];
            $columns = $this->columnIndex($payload);
            $dimIdx  = $columns[$dimension] ?? null;
            $valIdx  = $columns[$metric] ?? null;
            if ($dimIdx === null || $valIdx === null) {
                continue;
            }

            $rows = [];
            foreach (($payload['rows'] ?? []) as $row) {
                $value = (int) ($row[$valIdx] ?? 0);

                $rows[] = [
                    'label' => $this->humanizeDimension((string) ($row[$dimIdx] ?? '')),
                    'value' => $value,
                ];
            }

            if ($rows !== []) {
                $breakdowns[] = ['key' => $dimension, 'label' => $label, 'type' => 'bar', 'rows' => $rows];
            }
        }

        $topVideos = $this->topVideos($token, $from, $to);
        if ($topVideos !== null) {
            $breakdowns[] = $topVideos;
        }

        return $breakdowns;
    }

    /**
     * Best-performing videos. The Analytics API returns bare video IDs, so
     * titles are resolved through the Data API in one batched call.
     *
     * @return array<string,mixed>|null
     */
    private function topVideos(string $token, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        $payload = $this->analyticsReport($token, $from, $to, 'views,estimatedMinutesWatched,likes,comments', [
            'dimensions' => 'video',
            'sort'       => '-views',
            'maxResults' => 10,
        ]);

        if ($payload === null || ($payload['rows'] ?? []) === []) {
            return null;
        }

        $columns = $this->columnIndex($payload);
        $ids     = array_values(array_filter(array_map(
            fn ($row) => (string) ($row[$columns['video'] ?? 0] ?? ''),
            $payload['rows'],
        )));

        $titles = [];
        if ($ids !== []) {
            $resp = Http::withToken($token)->get('https://www.googleapis.com/youtube/v3/videos', [
                'part' => 'snippet',
                'id'   => implode(',', $ids),
            ]);

            foreach (($resp->successful() ? ($resp->json('items') ?? []) : []) as $item) {
                $titles[$item['id'] ?? ''] = $item['snippet']['title'] ?? '';
            }
        }

        $records = [];
        foreach ($payload['rows'] as $row) {
            $id = (string) ($row[$columns['video'] ?? 0] ?? '');
            $records[] = [
                $titles[$id] ?? $id,
                (int) ($row[$columns['views'] ?? 1] ?? 0),
                (int) ($row[$columns['estimatedMinutesWatched'] ?? 2] ?? 0),
                (int) ($row[$columns['likes'] ?? 3] ?? 0),
                (int) ($row[$columns['comments'] ?? 4] ?? 0),
            ];
        }

        return [
            'key'     => 'top_videos',
            'label'   => 'Top videos',
            'type'    => 'table',
            'columns' => ['Video', 'Views', 'Watch min.', 'Likes', 'Comments'],
            'records' => $records,
        ];
    }

    /** Google's SHOUTING_SNAKE dimension values, rendered readable. */
    private const DIMENSION_LABELS = [
        'YT_SEARCH'          => 'YouTube search',
        'YT_CHANNEL'         => 'Channel page',
        'YT_OTHER_PAGE'      => 'Other YouTube page',
        'RELATED_VIDEO'      => 'Suggested videos',
        'SUBSCRIBER'         => 'Subscriptions feed',
        'EXT_URL'            => 'External sites',
        'NO_LINK_OTHER'      => 'Direct or unknown',
        'SHORTS'             => 'Shorts feed',
        'ADVERTISING'        => 'Advertising',
        'PLAYLIST'           => 'Playlists',
        'NOTIFICATION'       => 'Notifications',
        'MOBILE'             => 'Mobile', 'DESKTOP' => 'Desktop', 'TABLET' => 'Tablet',
        'TV'                 => 'TV', 'GAME_CONSOLE' => 'Game console',
        'WATCH'              => 'Watch page', 'EMBEDDED' => 'Embedded player',
        'CHANNEL'            => 'Channel page', 'SEARCH' => 'Search results',
        'IOS'                => 'iOS', 'ANDROID' => 'Android', 'MACINTOSH' => 'macOS',
        'WINDOWS'            => 'Windows', 'LINUX' => 'Linux',
    ];

    private function humanizeDimension(string $value): string
    {
        if ($value === '') {
            return 'Unknown';
        }

        if (isset(self::DIMENSION_LABELS[$value])) {
            return self::DIMENSION_LABELS[$value];
        }

        // ISO country codes stay uppercase — "DZ", not "Dz".
        if (preg_match('/^[A-Z]{2}$/', $value)) {
            return $value;
        }

        return ucfirst(strtolower(str_replace('_', ' ', $value)));
    }

    /**
     * Turn the Analytics API's columnHeaders/rows matrices into the daily
     * series shape Page Insights expects. Column order is read from the headers
     * rather than assumed, since Google may reorder them.
     *
     * Metric mapping, given what the public API actually serves:
     *   impressions   → views          (video plays; the headline YouTube number)
     *   reach         → stays 0        (no unique-viewer metric exists)
     *   engagement    → likes + comments + shares
     *   profile_views → stays 0        (no channel-page-views metric exists)
     *
     * Thumbnail `impressions` is Studio-only — the public Analytics API rejects
     * it as an unknown identifier — so views carries the impressions column
     * rather than being reported twice under two different labels.
     *
     * @param  array<string,mixed>  $payload
     * @return array{totals: array<string,int>, daily: array<int, array<string,mixed>>, note: ?string}
     */
    private function mapAnalyticsReport(array $payload, int $subscribers): array
    {
        $columns = $this->columnIndex($payload);

        $value = static fn (array $row, string $name): int => isset($columns[$name])
            ? (int) ($row[$columns[$name]] ?? 0)
            : 0;

        $daily      = [];
        $views      = 0;
        $engagement = 0;
        $watchTime  = 0;
        $netSubs    = 0;

        foreach (($payload['rows'] ?? []) as $row) {
            $date = isset($columns['day']) ? (string) ($row[$columns['day']] ?? '') : '';
            if ($date === '') {
                continue;
            }

            $dayViews = $value($row, 'views');
            $dayEng   = $value($row, 'likes') + $value($row, 'comments') + $value($row, 'shares');

            $views      += $dayViews;
            $engagement += $dayEng;
            $watchTime  += $value($row, 'estimatedMinutesWatched');
            $netSubs    += $value($row, 'subscribersGained') - $value($row, 'subscribersLost');

            $daily[] = [
                'date'          => $date,
                'reach'         => 0,
                'impressions'   => $dayViews,
                'engagement'    => $dayEng,
                'profile_views' => 0,
            ];
        }

        $notes = ['Impressions are YouTube views; YouTube exposes no reach or profile-views metric'];
        if ($watchTime > 0) {
            $notes[] = number_format($watchTime).' minutes watched';
        }
        if ($netSubs !== 0) {
            $notes[] = sprintf('%+d subscribers', $netSubs);
        }

        return [
            'totals' => [
                'followers'     => $subscribers,
                'reach'         => 0,
                'impressions'   => $views,
                'engagement'    => $engagement,
                'profile_views' => 0,
            ],
            'daily' => $daily,
            'note'  => $notes === [] ? null : ucfirst(implode(' · ', $notes)).'.',
        ];
    }

    /**
     * name => column position, from an Analytics report's columnHeaders.
     *
     * @param  array<string,mixed>  $payload
     * @return array<string,int>
     */
    private function columnIndex(array $payload): array
    {
        $columns = [];
        foreach (($payload['columnHeaders'] ?? []) as $index => $header) {
            $columns[$header['name'] ?? ''] = $index;
        }

        return $columns;
    }

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            return $integration;
        }

        $tokenResp = Http::asForm()->post(self::TOKEN_URL, [
            'grant_type'    => 'refresh_token',
            'refresh_token' => $integration->refresh_token,
            'client_id'     => config('services.youtube.client_id'),
            'client_secret' => config('services.youtube.client_secret'),
        ])->throw()->json();

        // Google does not return a new refresh_token on refresh — keep the existing one.
        return tap($integration)->update([
            'access_token'     => $tokenResp['access_token'],
            'token_expiration' => isset($tokenResp['expires_in'])
                ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                : null,
        ]);
    }

    /**
     * Find the first video entry in the post's media array.
     *
     * @param  array<int, array<string, mixed>>  $media
     * @return array<string, mixed>|null
     */
    private function findVideo(array $media): ?array
    {
        foreach ($media as $entry) {
            $ref = $entry['path'] ?? $entry['url'] ?? '';
            $ext = strtolower(pathinfo(parse_url((string) $ref, PHP_URL_PATH) ?: (string) $ref, PATHINFO_EXTENSION));

            if (! empty($entry['is_video']) || in_array($ext, self::VIDEO_EXTENSIONS, true)) {
                return $entry;
            }
        }
        return null;
    }

    /** Read the raw video bytes — prefer local storage, fall back to the public URL. */
    private function fetchBytes(array $video): ?string
    {
        $path = $video['path'] ?? null;
        if ($path && Storage::disk('public')->exists($path)) {
            return Storage::disk('public')->get($path);
        }

        $url = $video['url'] ?? null;
        if ($url) {
            $resp = Http::timeout(120)->get($url);
            if ($resp->successful()) {
                return $resp->body();
            }
        }

        return null;
    }

    private function buildTitle(string $content): string
    {
        $firstLine = trim(strtok($content, "\n") ?: '');
        $title     = $this->sanitizeText($firstLine, 100);

        return $title !== '' ? $title : 'Untitled video';
    }

    /** YouTube rejects < and > in title/description and caps their length. */
    private function sanitizeText(string $text, int $max): string
    {
        $clean = str_replace(['<', '>'], '', $text);
        return Str::limit(trim($clean), $max, '');
    }

    private function resolvePrivacy(array $postData, Integration $integration): string
    {
        $privacy = $postData['youtube_privacy']
            ?? data_get($integration->additional_settings, 'default_privacy', 'public');

        $privacy = strtolower((string) $privacy);

        return in_array($privacy, self::VALID_PRIVACY, true) ? $privacy : 'public';
    }

    private function mimeFor(array $video): string
    {
        $ref = $video['path'] ?? $video['url'] ?? '';
        $ext = strtolower(pathinfo(parse_url((string) $ref, PHP_URL_PATH) ?: (string) $ref, PATHINFO_EXTENSION));

        return match ($ext) {
            'mov'         => 'video/quicktime',
            'avi'         => 'video/x-msvideo',
            'webm'        => 'video/webm',
            'wmv'         => 'video/x-ms-wmv',
            'flv'         => 'video/x-flv',
            'mpeg', 'mpg' => 'video/mpeg',
            default       => 'video/mp4',
        };
    }

    private function throwFriendlyError(Response $resp): never
    {
        $status = $resp->status();
        $body   = $resp->json() ?? [];
        $error  = $body['error'] ?? [];
        $reason = $error['errors'][0]['reason'] ?? ($error['status'] ?? '');
        $msg    = $error['message'] ?? '';

        if (in_array($status, [401], true) || $reason === 'authError') {
            throw new \RuntimeException('YouTube authorization expired or was revoked. Disconnect the channel and reconnect it.');
        }
        if ($reason === 'quotaExceeded' || $reason === 'dailyLimitExceeded' || $status === 429) {
            throw new \RuntimeException('YouTube upload quota exceeded for today. Try again later.');
        }
        if ($reason === 'forbidden' || $status === 403) {
            throw new \RuntimeException('YouTube refused the upload. Check that the channel allows uploads and the app has the youtube.upload scope. ' . $msg);
        }
        if ($reason === 'youtubeSignupRequired') {
            throw new \RuntimeException('This Google account has no YouTube channel. Create a channel first, then reconnect.');
        }

        throw new \RuntimeException('Failed to upload to YouTube: ' . ($msg ?: ('HTTP ' . $status)));
    }
}
