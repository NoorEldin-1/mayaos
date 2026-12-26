<?php

namespace App\Integrations\Providers\Insights;

use App\Integrations\Providers\TwitterIntegration;
use App\Integrations\Support\InsightsUnavailable;
use App\Models\Integration;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * X PAGE INSIGHTS — a dedicated, read-only analytics connection.
 *
 * Runs on its OWN X developer app (TWITTER_PAGE_INSIGHTS_CLIENT_ID): X keeps one
 * live OAuth 2.0 grant per (app, X user), so sharing the posting app would make
 * this connection revoke the posting connection's tokens for the same account.
 *
 * Data (OAuth 2.0 user context, tweet.read + users.read):
 *  - account counters from /2/users/me public_metrics, snapshotted daily so
 *    growth can be shown (X serves no follower history);
 *  - the account's own posts in the window from /2/users/:id/tweets with
 *    public_metrics (impressions, likes, replies, reposts, quotes, bookmarks)
 *    and, for posts from the last 30 days, non_public_metrics (link clicks,
 *    profile clicks, engagements) — X only serves those for 30 days.
 *
 * X bills reads per post returned (deduplicated per UTC day), so the number of
 * posts read per refresh is capped (services.twitter_page_insights.max_posts)
 * and results are cached briefly.
 */
class TwitterPageInsightsIntegration extends TwitterIntegration
{
    private const API = 'https://api.x.com/2';

    private const CACHE_SECONDS = 600;

    private const NON_PUBLIC_DAYS = 30;

    public function identifier(): string
    {
        return 'twitter_page_insights';
    }

    public function name(): string
    {
        return 'X (Twitter) Page Insights';
    }

    public function insightsPlatform(): string
    {
        return 'twitter';
    }

    public function supportsPageInsights(): bool
    {
        return true;
    }

    public function pageInsightsRequirement(): ?string
    {
        return null;
    }

    protected function clientId(): ?string
    {
        return config('services.twitter_page_insights.client_id');
    }

    protected function clientSecret(): ?string
    {
        return config('services.twitter_page_insights.client_secret');
    }

    /** Read-only: no tweet.write / media scopes. */
    protected function oauthScopes(): string
    {
        return 'tweet.read users.read offline.access';
    }

    /** Analytics-only — publishing stays on the X (Twitter) social connection. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException(
            'X (Twitter) Page Insights is a read-only analytics connection. Use the X (Twitter) connection to publish.'
        );
    }

    public function insightsCounters(): array
    {
        return [
            'followers' => 'Followers',
            'following' => 'Following',
            'posts'     => 'Posts',
            'listed'    => 'Listed',
        ];
    }

    /** Window aggregates shown as KPI tiles next to the counters. */
    public function insightsPeriodKpis(): array
    {
        return [
            'impressions' => 'Impressions',
            'engagement'  => 'Engagements',
        ];
    }

    public function fetchPageInsights(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        if (! $integration->access_token || ! $integration->provider_identifier) {
            return null;
        }

        $cacheKey = 'x-insights:'.$integration->provider_identifier.':'.Carbon::instance($from)->toDateString();

        return Cache::remember($cacheKey, self::CACHE_SECONDS, fn () => $this->fetchFresh($integration, $from, $to));
    }

    private function fetchFresh(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        $token = (string) $integration->access_token;

        $userResp = Http::withToken($token)->get(self::API.'/users/me', [
            'user.fields' => 'public_metrics,description,verified,verified_type,created_at,location,url,'
                .'profile_image_url,name,username,protected,entities',
        ]);
        $this->guardInsightsResponse($userResp, 'X');

        if ($userResp->failed()) {
            return null;
        }

        $user    = $userResp->json('data', []);
        $metrics = $user['public_metrics'] ?? [];

        $followers = (int) ($metrics['followers_count'] ?? 0);
        $following = (int) ($metrics['following_count'] ?? 0);
        $postCount = (int) ($metrics['post_count'] ?? $metrics['tweet_count'] ?? 0);
        $listed    = (int) ($metrics['listed_count'] ?? 0);
        $likesGiven = (int) ($metrics['like_count'] ?? 0);
        $mediaCount = (int) ($metrics['media_count'] ?? 0);

        [$posts, $truncated, $nonPublicOk] = $this->ownPosts($token, (string) $user['id'], $from);

        // Aggregate per post and per publish day.
        $sum = ['impressions' => 0, 'likes' => 0, 'replies' => 0, 'reposts' => 0, 'quotes' => 0,
            'bookmarks' => 0, 'link_clicks' => 0, 'profile_clicks' => 0, 'engagement' => 0];
        $daily = [];
        $weekday = [];
        $rows = [];

        foreach ($posts as $post) {
            $pm  = $post['public_metrics'] ?? [];
            $npm = $post['non_public_metrics'] ?? [];

            $p = [
                'impressions'    => (int) ($npm['impression_count'] ?? $pm['impression_count'] ?? 0),
                'likes'          => (int) ($pm['like_count'] ?? 0),
                'replies'        => (int) ($pm['reply_count'] ?? 0),
                'reposts'        => (int) ($pm['retweet_count'] ?? 0),
                'quotes'         => (int) ($pm['quote_count'] ?? 0),
                'bookmarks'      => (int) ($pm['bookmark_count'] ?? 0),
                'link_clicks'    => (int) ($npm['url_link_clicks'] ?? 0),
                'profile_clicks' => (int) ($npm['user_profile_clicks'] ?? 0),
            ];
            $p['engagement'] = isset($npm['engagements'])
                ? (int) $npm['engagements']
                : $p['likes'] + $p['replies'] + $p['reposts'] + $p['quotes'] + $p['bookmarks'];

            foreach ($p as $k => $v) {
                $sum[$k] += $v;
            }

            $created = isset($post['created_at']) ? Carbon::parse($post['created_at'])->utc() : null;
            if ($created) {
                $day = $created->toDateString();
                $daily[$day] ??= ['date' => $day, 'reach' => 0, 'impressions' => 0, 'engagement' => 0, 'profile_views' => 0];
                $daily[$day]['impressions'] += $p['impressions'];
                $daily[$day]['engagement']  += $p['engagement'];

                $wd = $created->format('l');
                $weekday[$wd] ??= ['posts' => 0, 'impressions' => 0];
                $weekday[$wd]['posts']++;
                $weekday[$wd]['impressions'] += $p['impressions'];
            }

            $rows[] = [
                mb_strimwidth(trim(preg_replace('/\s+/', ' ', (string) ($post['text'] ?? ''))) ?: '(media post)', 0, 90, '…'),
                $created ? $created->format('Y-m-d') : '—',
                $p['impressions'], $p['likes'], $p['replies'], $p['reposts'], $p['bookmarks'], $p['link_clicks'],
            ];
        }

        $examined = count($posts);
        $rate = fn (int $a, int $b, int $dp = 2): float => $b > 0 ? round($a * 100 / $b, $dp) : 0.0;
        $avg  = fn (int $n): float => $examined ? round($n / $examined, 1) : 0.0;

        usort($rows, fn ($a, $b) => $b[2] <=> $a[2]);

        $order = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        $weekdayRows = [];
        foreach ($order as $wd) {
            if (isset($weekday[$wd])) {
                $weekdayRows[] = ['label' => $wd, 'value' => (int) round($weekday[$wd]['impressions'] / max(1, $weekday[$wd]['posts']))];
            }
        }

        $joined = isset($user['created_at']) ? Carbon::parse($user['created_at']) : null;
        $website = $user['entities']['url']['urls'][0]['expanded_url'] ?? ($user['url'] ?? '');

        $profile = [
            ['Name', (string) ($user['name'] ?? '')],
            ['Username', '@'.($user['username'] ?? '')],
            ['Verified', ! empty($user['verified']) ? 'Yes'.(! empty($user['verified_type']) && $user['verified_type'] !== 'none' ? ' ('.$user['verified_type'].')' : '') : 'No'],
            ['Protected (private) account', ! empty($user['protected']) ? 'Yes' : 'No'],
            ['Bio', (string) (($user['description'] ?? '') ?: 'No bio')],
            ['Location', (string) (($user['location'] ?? '') ?: 'Not set')],
            ['Joined', $joined ? $joined->format('Y-m-d') : '—'],
        ];
        if ($website !== '') {
            $profile[] = ['Website', (string) $website];
        }
        $profile[] = ['Profile link', 'https://x.com/'.($user['username'] ?? '')];

        $note = 'Followers, following, posts and listed are lifetime counters; growth is measured from the daily snapshots Kha Marketing takes. '
            .'Impressions and engagements are for the '.$examined.' post'.($examined === 1 ? '' : 's').' published in this period'
            .($truncated ? ' (the most recent '.$examined.')' : '').', charted by the day each post was published. '
            .($nonPublicOk
                ? 'Link clicks and profile clicks are available for posts from the last 30 days only. '
                : 'Link and profile clicks were not available for this account. ')
            .'X does not provide reach, profile visits or audience demographics through its API.';

        return [
            'totals' => [
                'followers'     => $followers,
                'reach'         => 0,
                'impressions'   => $sum['impressions'],
                'engagement'    => $sum['engagement'],
                'profile_views' => 0,
            ],
            'counters' => [
                'followers' => $followers,
                'following' => $following,
                'posts'     => $postCount,
                'listed'    => $listed,
            ],
            'daily' => array_values($daily),
            'note' => $note,
            'extra' => [
                ['key' => 'x_posts_in_period', 'label' => 'Posts in period', 'value' => $examined, 'format' => 'number'],
                ['key' => 'x_engagement_rate', 'label' => 'Engagement rate', 'value' => $rate($sum['engagement'], $sum['impressions']), 'format' => 'percent'],
                ['key' => 'x_avg_impressions', 'label' => 'Avg. impressions per post', 'value' => $avg($sum['impressions']), 'format' => 'decimal'],
                ['key' => 'x_avg_engagement', 'label' => 'Avg. engagements per post', 'value' => $avg($sum['engagement']), 'format' => 'decimal'],
                ['key' => 'x_likes', 'label' => 'Likes received', 'value' => $sum['likes'], 'format' => 'number'],
                ['key' => 'x_replies', 'label' => 'Replies', 'value' => $sum['replies'], 'format' => 'number'],
                ['key' => 'x_reposts', 'label' => 'Reposts', 'value' => $sum['reposts'], 'format' => 'number'],
                ['key' => 'x_quotes', 'label' => 'Quotes', 'value' => $sum['quotes'], 'format' => 'number'],
                ['key' => 'x_bookmarks', 'label' => 'Bookmarks', 'value' => $sum['bookmarks'], 'format' => 'number'],
                ['key' => 'x_link_clicks', 'label' => 'Link clicks', 'value' => $sum['link_clicks'], 'format' => 'number'],
                ['key' => 'x_profile_clicks', 'label' => 'Profile clicks', 'value' => $sum['profile_clicks'], 'format' => 'number'],
                ['key' => 'x_link_ctr', 'label' => 'Link click-through rate', 'value' => $rate($sum['link_clicks'], $sum['impressions']), 'format' => 'percent'],
                ['key' => 'x_media_count', 'label' => 'Media posted (lifetime)', 'value' => $mediaCount, 'format' => 'number'],
                ['key' => 'x_likes_given', 'label' => 'Posts liked (lifetime)', 'value' => $likesGiven, 'format' => 'number'],
                ['key' => 'x_follower_ratio', 'label' => 'Followers / following', 'value' => $following > 0 ? round($followers / $following, 2) : 0, 'format' => 'decimal'],
                ['key' => 'x_account_age', 'label' => 'Account age (days)', 'value' => $joined ? (int) $joined->diffInDays(now()) : 0, 'format' => 'number'],
            ],
            'breakdowns' => [
                [
                    'key' => 'x_profile',
                    'label' => 'X profile',
                    'type' => 'table',
                    'columns' => ['Profile detail', 'Value'],
                    'records' => $profile,
                ],
                [
                    'key' => 'x_engagement_mix',
                    'label' => 'Engagement mix (period)',
                    'type' => 'bar',
                    'rows' => [
                        ['label' => 'Likes', 'value' => $sum['likes']],
                        ['label' => 'Replies', 'value' => $sum['replies']],
                        ['label' => 'Reposts', 'value' => $sum['reposts']],
                        ['label' => 'Quotes', 'value' => $sum['quotes']],
                        ['label' => 'Bookmarks', 'value' => $sum['bookmarks']],
                        ['label' => 'Link clicks', 'value' => $sum['link_clicks']],
                        ['label' => 'Profile clicks', 'value' => $sum['profile_clicks']],
                    ],
                ],
                [
                    'key' => 'x_weekday',
                    'label' => 'Avg. impressions per post by weekday',
                    'type' => 'bar',
                    'rows' => $weekdayRows,
                ],
                [
                    'key' => 'x_top_posts',
                    'label' => 'Top posts by impressions (period)',
                    'type' => 'table',
                    'columns' => ['Post', 'Date', 'Impressions', 'Likes', 'Replies', 'Reposts', 'Bookmarks', 'Link clicks'],
                    'records' => array_slice($rows, 0, 20),
                ],
            ],
        ];
    }

    /**
     * The account's own posts (reposts excluded) published since $from, newest
     * first, capped at max_posts. non_public_metrics are requested only for the
     * last 30 days, the only range X serves them for; a second read of the same
     * posts within the UTC day is not billed again by X.
     *
     * @return array{0: array<int,array<string,mixed>>, 1: bool, 2: bool}
     */
    private function ownPosts(string $token, string $userId, \DateTimeInterface $from): array
    {
        $max   = max(5, (int) config('services.twitter_page_insights.max_posts', 100));
        $start = Carbon::instance($from)->utc();
        $npCut = now()->utc()->subDays(self::NON_PUBLIC_DAYS)->addMinutes(5);

        $withNonPublic = $start->greaterThanOrEqualTo($npCut);
        [$posts, $truncated] = $this->timeline($token, $userId, $start, $max, $withNonPublic);

        $nonPublicOk = $withNonPublic;
        if ($withNonPublic && $posts === null) {
            // Some accounts (e.g. protected) can't be read with non-public fields.
            [$posts, $truncated] = $this->timeline($token, $userId, $start, $max, false);
            $nonPublicOk = false;
        } elseif (! $withNonPublic) {
            // Window longer than 30 days: public metrics for all, then non-public
            // for the recent part, merged by post id.
            [$recent] = $this->timeline($token, $userId, $npCut, $max, true);
            if ($recent !== null) {
                $byId = [];
                foreach ($recent as $r) {
                    $byId[$r['id']] = $r['non_public_metrics'] ?? null;
                }
                foreach ($posts ?? [] as $i => $p) {
                    if (! empty($byId[$p['id'] ?? ''])) {
                        $posts[$i]['non_public_metrics'] = $byId[$p['id']];
                    }
                }
                $nonPublicOk = true;
            }
        }

        return [$posts ?? [], $truncated, $nonPublicOk];
    }

    /**
     * @return array{0: array<int,array<string,mixed>>|null, 1: bool} null posts when the request was refused
     */
    private function timeline(string $token, string $userId, Carbon $start, int $max, bool $nonPublic): array
    {
        $posts = [];
        $next  = null;

        do {
            $resp = Http::withToken($token)->get(self::API."/users/{$userId}/tweets", array_filter([
                'max_results'      => min(100, max(5, $max - count($posts))),
                'start_time'       => $start->format('Y-m-d\TH:i:s\Z'),
                'exclude'          => 'retweets',
                'tweet.fields'     => 'created_at,public_metrics'.($nonPublic ? ',non_public_metrics' : ''),
                'pagination_token' => $next,
            ]));

            // Throttle and auth problems surface; a refusal of the non-public
            // fields is handled by the caller retrying with public fields only.
            $failure = InsightsUnavailable::fromResponse($resp, 'X');
            if ($failure !== null && $failure->reason === InsightsUnavailable::THROTTLED) {
                throw $failure;
            }
            if ($resp->failed()) {
                if ($nonPublic) {
                    return [null, false];
                }
                $this->guardInsightsResponse($resp, 'X');

                return [[], false];
            }

            foreach ((array) $resp->json('data', []) as $post) {
                $posts[] = $post;
            }

            $next = $resp->json('meta.next_token');
        } while ($next && count($posts) < $max);

        return [array_slice($posts, 0, $max), (bool) $next];
    }
}
