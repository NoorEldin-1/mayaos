<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

class PinterestIntegration extends AbstractIntegration
{
    private const AUTH_URL  = 'https://www.pinterest.com/oauth/';
    private const TOKEN_URL = 'https://api.pinterest.com/v5/oauth/token';
    private const USER_URL  = 'https://api.pinterest.com/v5/user_account';
    private const PINS_URL  = 'https://api.pinterest.com/v5/pins';

    public function identifier(): string { return 'pinterest'; }
    public function name(): string { return 'Pinterest'; }

    protected function callbackUrl(): string
    {
        return config('app.url') . '/api/integrations/callback/pinterest';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('pinterest_oauth_state', $state);

        return self::AUTH_URL . '?' . http_build_query([
            'client_id'     => config('services.pinterest.client_id'),
            'redirect_uri'  => $this->callbackUrl(),
            'response_type' => 'code',
            'scope'         => 'boards:read,pins:read,pins:write,user_accounts:read',
            'state'         => $state,
        ]);
    }

    public function handleCallback(array $params): array
    {
        $tokenResp = Http::withBasicAuth(
            config('services.pinterest.client_id'),
            config('services.pinterest.client_secret')
        )
        ->asForm()
        ->post(self::TOKEN_URL, [
            'grant_type'   => 'authorization_code',
            'code'         => $params['code'],
            'redirect_uri' => $this->callbackUrl(),
        ])
        ->throw()
        ->json();

        $user = Http::withToken($tokenResp['access_token'])
            ->get(self::USER_URL)
            ->throw()
            ->json();

        return [
            'name'                => $user['username'] ?? '',
            'username'            => $user['username'] ?? '',
            'profile_picture'     => $user['profile_image'] ?? null,
            'provider_identifier' => $user['username'] ?? '',
            'access_token'        => $tokenResp['access_token'],
            'refresh_token'       => $tokenResp['refresh_token'] ?? null,
            'token_expiration'    => isset($tokenResp['expires_in'])
                ? now()->addSeconds($tokenResp['expires_in'])->toDateTimeString()
                : null,
            'refresh_token_expiration' => isset($tokenResp['refresh_token_expires_in'])
                ? now()->addSeconds($tokenResp['refresh_token_expires_in'])->toDateTimeString()
                : null,
        ];
    }

    public function publish(Integration $integration, array $postData): array
    {
        $imageUrl = $postData['media_url'] ?? null;

        if (! $imageUrl) {
            throw new \RuntimeException('Pinterest requires an image URL to create a Pin.');
        }

        $body = [
            'title'       => mb_substr($postData['content'] ?? '', 0, 100),
            'description' => $postData['content'] ?? '',
            'media_source' => [
                'source_type' => 'image_url',
                'url'         => $imageUrl,
            ],
        ];

        if (! empty($postData['board_id'])) {
            $body['board_id'] = $postData['board_id'];
        }

        $resp = Http::withToken($integration->access_token)
            ->post(self::PINS_URL, $body)
            ->throw()
            ->json();

        return [
            'id'  => $resp['id'] ?? '',
            'url' => isset($resp['id']) ? 'https://pinterest.com/pin/' . $resp['id'] : 'https://pinterest.com',
        ];
    }

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            return $integration;
        }

        $tokenResp = Http::withBasicAuth(
            config('services.pinterest.client_id'),
            config('services.pinterest.client_secret')
        )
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
