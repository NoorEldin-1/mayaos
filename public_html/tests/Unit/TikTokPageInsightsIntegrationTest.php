<?php

namespace Tests\Unit;

use App\Integrations\Providers\Insights\TikTokPageInsightsIntegration;
use App\Models\Integration;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class TikTokPageInsightsIntegrationTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        config([
            'app.url' => 'https://example.test',
            'services.tiktok_page_insights.client_id' => 'sandbox-client',
            'services.tiktok_page_insights.client_secret' => 'sandbox-secret',
        ]);
    }

    public function test_insights_oauth_requests_only_the_display_api_scopes(): void
    {
        $provider = new TikTokPageInsightsIntegration;
        parse_str((string) parse_url($provider->redirectUrl(), PHP_URL_QUERY), $query);
        $scopes = explode(',', $query['scope']);

        $this->assertSame('https://example.test/integrations/callback/analytics', $query['redirect_uri']);
        $this->assertContains('user.info.basic', $scopes);
        $this->assertContains('user.info.profile', $scopes);
        $this->assertContains('user.info.stats', $scopes);
        $this->assertContains('video.list', $scopes);
        $this->assertNotContains('video.publish', $scopes);
    }

    public function test_it_maps_every_available_profile_and_public_video_metric(): void
    {
        Http::fake(function (Request $request) {
            if (str_starts_with($request->url(), 'https://open.tiktokapis.com/v2/user/info/')) {
                return Http::response(['data' => ['user' => [
                    'follower_count' => 2500,
                    'following_count' => 125,
                    'likes_count' => 6300,
                    'video_count' => 2,
                    'username' => 'khamarketing',
                    'bio_description' => 'Social media management',
                    'profile_deep_link' => 'https://www.tiktok.com/@khamarketing',
                    'is_verified' => true,
                ]]]);
            }

            if (str_starts_with($request->url(), 'https://open.tiktokapis.com/v2/video/list/')) {
                return Http::response(['data' => [
                    'videos' => [
                        [
                            'id' => 'video-1', 'title' => 'First video', 'create_time' => 1722470400,
                            'duration' => 30, 'view_count' => 1000, 'like_count' => 100,
                            'comment_count' => 20, 'share_count' => 10,
                        ],
                        [
                            'id' => 'video-2', 'title' => 'Second video', 'create_time' => 1722556800,
                            'duration' => 90, 'view_count' => 500, 'like_count' => 50,
                            'comment_count' => 5, 'share_count' => 2,
                        ],
                    ],
                    'has_more' => false,
                ]]);
            }

            return Http::response([], 404);
        });

        $result = (new TikTokPageInsightsIntegration)->fetchPageInsights(
            new Integration(['identifier' => 'tiktok_page_insights', 'provider_identifier' => 'open-id', 'access_token' => 'token']),
            now()->subDays(29),
            now(),
        );

        $this->assertSame([
            'followers' => 2500,
            'reach' => 0,
            'impressions' => 0,
            'engagement' => 0,
            'profile_views' => 0,
        ], $result['totals']);
        $this->assertSame([], $result['daily']);
        $this->assertSame(1500, collect($result['extra'])->firstWhere('key', 'video_views')['value']);
        $this->assertSame(187, collect($result['extra'])->firstWhere('key', 'video_engagement')['value']);
        $this->assertSame(60, collect($result['extra'])->firstWhere('key', 'average_video_duration')['value']);
        $this->assertSame(['Username', '@khamarketing'], $result['breakdowns'][0]['records'][0]);
        $this->assertSame(['Verification', 'Verified'], $result['breakdowns'][0]['records'][1]);
        $this->assertSame(['Profile link', 'https://www.tiktok.com/@khamarketing'], $result['breakdowns'][0]['records'][3]);
        $this->assertSame([1000, 100, 20, 10, '30s'], array_slice($result['breakdowns'][1]['records'][0], 2));

        Http::assertSent(fn (Request $request) => str_starts_with($request->url(), 'https://open.tiktokapis.com/v2/video/list/')
            && $request->method() === 'POST'
            && $request['max_count'] === 20);
    }

    public function test_insights_token_refresh_uses_the_insights_client(): void
    {
        Http::fake([
            'https://open.tiktokapis.com/v2/oauth/token/' => Http::response(['data' => [
                'access_token' => 'fresh-access-token',
                'refresh_token' => 'fresh-refresh-token',
                'expires_in' => 86400,
                'refresh_expires_in' => 31536000,
            ]]),
        ]);

        $integration = new Integration([
            'identifier' => 'tiktok_page_insights',
            'access_token' => 'old-access-token',
            'refresh_token' => 'old-refresh-token',
        ]);

        (new TikTokPageInsightsIntegration)->refreshToken($integration);

        Http::assertSent(fn (Request $request) => $request->url() === 'https://open.tiktokapis.com/v2/oauth/token/'
            && $request['client_key'] === 'sandbox-client'
            && $request['client_secret'] === 'sandbox-secret'
            && $request['refresh_token'] === 'old-refresh-token');
    }
}
