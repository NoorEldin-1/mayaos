<?php

namespace Tests\Unit;

use App\Integrations\Providers\FacebookIntegration;
use App\Integrations\Providers\Insights\FacebookPageInsightsIntegration;
use App\Integrations\Providers\InstagramIntegration;
use App\Integrations\Providers\ThreadsIntegration;
use App\Models\Integration;
use App\Models\Post;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;
use RuntimeException;
use Tests\TestCase;

class MetaIntegrationsTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        config([
            'app.url' => 'https://example.test',
            'services.facebook.client_id' => 'facebook-id',
            'services.facebook.client_secret' => 'facebook-secret',
            'services.facebook.graph_version' => 'v22.0',
            'services.facebook_page_insights.client_id' => 'facebook-page-insights-id',
            'services.facebook_page_insights.client_secret' => 'facebook-page-insights-secret',
            'services.facebook_page_insights.graph_version' => 'v22.0',
            'services.instagram.client_id' => 'instagram-id',
            'services.instagram.client_secret' => 'instagram-secret',
            'services.threads.client_id' => 'threads-id',
            'services.threads.client_secret' => 'threads-secret',
        ]);
    }

    public function test_meta_oauth_redirects_request_insights_permissions(): void
    {
        $cases = [
            [new FacebookIntegration, 'read_insights'],
            [new InstagramIntegration, 'instagram_business_manage_insights'],
            [new ThreadsIntegration, 'threads_manage_insights'],
        ];

        foreach ($cases as [$provider, $scope]) {
            parse_str((string) parse_url($provider->redirectUrl(), PHP_URL_QUERY), $query);

            $this->assertContains($scope, preg_split('/[,\s]+/', $query['scope']));
        }
    }

    public function test_facebook_page_insights_uses_the_dedicated_meta_app_credentials(): void
    {
        parse_str((string) parse_url((new FacebookPageInsightsIntegration)->redirectUrl(), PHP_URL_QUERY), $query);

        $this->assertSame('facebook-page-insights-id', $query['client_id']);
        $this->assertSame('https://example.test/integrations/callback/facebook_page_insights', $query['redirect_uri']);
        $this->assertContains('read_insights', preg_split('/[,\s]+/', $query['scope']));
        $this->assertNotContains('pages_manage_posts', preg_split('/[,\s]+/', $query['scope']));
    }

    public function test_threads_rejects_an_invalid_oauth_state_before_exchanging_code(): void
    {
        Http::preventStrayRequests();
        Session::put('threads_oauth_state', 'expected-state');

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('Invalid OAuth state');

        (new ThreadsIntegration)->handleCallback([
            'code' => 'authorization-code',
            'state' => 'wrong-state',
        ]);
    }

    public function test_facebook_publishes_to_the_selected_page(): void
    {
        Http::fake([
            'https://graph.facebook.com/v22.0/page-b/feed' => Http::response(['id' => 'page-b_post-1']),
        ]);

        $integration = new Integration([
            'identifier' => 'facebook',
            'access_token' => 'user-token',
            'additional_settings' => [
                'selected_page_id' => 'page-b',
                'pages' => [
                    ['id' => 'page-a', 'name' => 'Page A', 'access_token' => 'token-a'],
                    ['id' => 'page-b', 'name' => 'Page B', 'access_token' => 'token-b'],
                ],
            ],
        ]);

        $result = (new FacebookIntegration)->publish($integration, ['content' => 'Hello']);

        $this->assertSame('page-b_post-1', $result['id']);
        Http::assertSent(fn (Request $request) => $request->url() === 'https://graph.facebook.com/v22.0/page-b/feed'
            && $request['access_token'] === 'token-b');
    }

    public function test_meta_providers_map_remote_insights_to_post_metrics(): void
    {
        Http::fake(function (Request $request) {
            $url = $request->url();

            if (str_contains($url, 'graph.facebook.com/v22.0/page-b_post-1/insights')) {
                return Http::response(['data' => [
                    ['name' => 'post_impressions', 'values' => [['value' => 120]]],
                    ['name' => 'post_impressions_unique', 'values' => [['value' => 80]]],
                    ['name' => 'post_clicks', 'values' => [['value' => 9]]],
                ]]);
            }
            if (str_contains($url, 'graph.facebook.com/v22.0/page-b_post-1')) {
                return Http::response([
                    'likes' => ['summary' => ['total_count' => 11]],
                    'comments' => ['summary' => ['total_count' => 4]],
                    'shares' => ['count' => 3],
                ]);
            }
            if (str_contains($url, 'graph.instagram.com/v22.0/ig-media-1/insights')) {
                parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
                $values = ['views' => 140, 'reach' => 90, 'shares' => 5];
                $metric = $query['metric'];

                return Http::response(['data' => [[
                    'name' => $metric,
                    'values' => [['value' => $values[$metric]]],
                ]]]);
            }
            if (str_contains($url, 'graph.instagram.com/v22.0/ig-media-1')) {
                return Http::response(['like_count' => 13, 'comments_count' => 6]);
            }
            if (str_contains($url, 'graph.threads.net/v1.0/thread-1/insights')) {
                parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
                $values = ['views' => 160, 'likes' => 15, 'replies' => 7, 'reposts' => 2, 'quotes' => 1, 'shares' => 4];
                $metric = $query['metric'];

                return Http::response(['data' => [[
                    'name' => $metric,
                    'values' => [['value' => $values[$metric]]],
                ]]]);
            }

            return Http::response([], 404);
        });

        $facebook = new Integration([
            'identifier' => 'facebook',
            'additional_settings' => [
                'selected_page_id' => 'page-a',
                'pages' => [
                    ['id' => 'page-a', 'access_token' => 'page-a-token'],
                    ['id' => 'page-b', 'access_token' => 'page-b-token'],
                ],
            ],
        ]);
        $instagram = new Integration(['identifier' => 'instagram', 'access_token' => 'instagram-token']);
        $threads = new Integration(['identifier' => 'threads', 'access_token' => 'threads-token']);

        $this->assertSame(
            ['reach' => 80, 'impressions' => 120, 'likes' => 11, 'comments' => 4, 'shares' => 3, 'clicks' => 9],
            (new FacebookIntegration)->fetchInsights($facebook, new Post(['release_id' => 'page-b_post-1']))
        );
        Http::assertSent(fn (Request $request) => str_contains($request->url(), 'page-b_post-1')
            && $request['access_token'] === 'page-b-token');
        $this->assertSame(
            ['reach' => 90, 'impressions' => 140, 'likes' => 13, 'comments' => 6, 'shares' => 5, 'clicks' => 0],
            (new InstagramIntegration)->fetchInsights($instagram, new Post(['release_id' => 'ig-media-1']))
        );
        $this->assertSame(
            ['reach' => 0, 'impressions' => 160, 'likes' => 15, 'comments' => 7, 'shares' => 4, 'clicks' => 0],
            (new ThreadsIntegration)->fetchInsights($threads, new Post(['release_id' => 'thread-1']))
        );
    }
}
