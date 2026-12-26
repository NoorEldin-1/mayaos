<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

class RedditIntegration extends AbstractIntegration
{
    private const AUTH_URL  = 'https://www.reddit.com/api/v1/authorize';
    private const TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
    private const ME_URL    = 'https://oauth.reddit.com/api/v1/me';
    private const POST_URL  = 'https://oauth.reddit.com/api/submit';

    public function identifier(): string { return 'reddit'; }
    public function name(): string { return 'Reddit'; }

    protected function callbackUrl(): string
    {
        return config('app.url') . '/api/integrations/callback/reddit';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('reddit_oauth_state', $state);

        return self::AUTH_URL . '?' . http_build_query([
            'client_id'     => config('services.reddit.client_id'),
            'response_type' => 'code',
            'state'         => $state,
            'redirect_uri'  => $this->callbackUrl(),
            'duration'      => 'permanent',
            'scope'         => 'submit identity',
        ]);
    }

    public function handleCallback(array $params): array
    {
        $tokenResp = Http::withBasicAuth(
            config('services.reddit.client_id'),
            config('services.reddit.client_secret')
        )
        ->withHeaders(['User-Agent' => 'KhaMarketing/1.0'])
        ->asForm()
        ->post(self::TOKEN_URL, [
            'grant_type'   => 'authorization_code',
            'code'         => $params['code'],
            'redirect_uri' => $this->callbackUrl(),
        ])
        ->throw()
        ->json();

        $user = Http::withToken($tokenResp['access_token'])
            ->withHeaders(['User-Agent' => 'KhaMarketing/1.0'])
            ->get(self::ME_URL)
            ->throw()
            ->json();

        return [
            'name'                => $user['name'],
            'username'            => $user['name'],
            'profile_picture'     => $user['icon_img'] ?? null,
            'provider_identifier' => (string) $user['id'],
            'access_token'        => $tokenResp['access_token'],
            'refresh_token'       => $tokenResp['refresh_token'] ?? null,
            'token_expiration'    => isset($tokenResp['expires_in'])
                ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                : null,
        ];
    }

    public function publish(Integration $integration, array $postData): array
    {
        $subreddit = $postData['subreddit'] ?? null;

        if (! $subreddit) {
            throw new \RuntimeException('Reddit publishing requires a target subreddit in postData["subreddit"].');
        }

        $subredditName = preg_replace('#^/?r/#i', '', $subreddit);
        $titleSource   = $postData['title'] ?? ($postData['content'] ?? '');

        $resp = Http::withToken($integration->access_token)
            ->withHeaders(['User-Agent' => 'KhaMarketing/1.0 (social media scheduler)'])
            ->asForm()
            ->post(self::POST_URL, [
                'sr'       => $subredditName,
                'kind'     => 'self',
                'title'    => mb_substr($titleSource, 0, 300),
                'text'     => $postData['content'] ?? '',
                'api_type' => 'json',
                'resubmit' => true,
            ])
            ->throw()
            ->json();

        $postId  = $resp['json']['data']['id']   ?? '';
        $postUrl = $resp['json']['data']['url']  ?? "https://reddit.com/r/{$subredditName}";

        return ['id' => $postId, 'url' => $postUrl];
    }

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            return $integration;
        }

        $tokenResp = Http::withBasicAuth(
            config('services.reddit.client_id'),
            config('services.reddit.client_secret')
        )
        ->withHeaders(['User-Agent' => 'KhaMarketing/1.0'])
        ->asForm()
        ->post(self::TOKEN_URL, [
            'grant_type'    => 'refresh_token',
            'refresh_token' => $integration->refresh_token,
        ])
        ->throw()
        ->json();

        return tap($integration)->update([
            'access_token'     => $tokenResp['access_token'],
            'refresh_token'    => $tokenResp['refresh_token'] ?? $integration->refresh_token,
            'token_expiration' => isset($tokenResp['expires_in'])
                ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                : null,
        ]);
    }
}
