<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;

/**
 * Bluesky (AT Protocol) integration.
 *
 * Bluesky does not use standard OAuth redirect flow.
 * Users authenticate with their Bluesky handle + App Password.
 * Use connectWithCredentials() instead of the redirect/callback flow.
 */
class BlueskyIntegration extends AbstractIntegration
{
    private const BASE_URL  = 'https://bsky.social/xrpc';
    private const CREATE_SESSION = 'com.atproto.server.createSession';
    private const REFRESH_SESSION = 'com.atproto.server.refreshSession';
    private const CREATE_RECORD  = 'com.atproto.repo.createRecord';
    private const LEXICON_POST   = 'app.bsky.feed.post';

    public function identifier(): string { return 'bluesky'; }
    public function name(): string { return 'Bluesky'; }

    /**
     * Bluesky does not support OAuth redirect.
     * Returns a sentinel URL — the frontend should show a credentials form instead.
     */
    public function redirectUrl(): string
    {
        return config('app.url') . '/app/integrations/bluesky/connect';
    }

    /**
     * Not used for Bluesky. Use connectWithCredentials() instead.
     */
    public function handleCallback(array $params): array
    {
        return $this->connectWithCredentials(
            $params['identifier'] ?? '',
            $params['app_password'] ?? ''
        );
    }

    /**
     * Authenticate with Bluesky using handle + app password.
     * Returns the integration data array for persistence.
     */
    public function connectWithCredentials(string $handle, string $appPassword): array
    {
        if (! $handle || ! $appPassword) {
            throw new \InvalidArgumentException('Bluesky handle and app password are required.');
        }

        $resp = Http::post(self::BASE_URL . '/' . self::CREATE_SESSION, [
            'identifier' => $handle,
            'password'   => $appPassword,
        ])->throw()->json();

        $did = $resp['did'];

        // Fetch profile details
        $profile = Http::withToken($resp['accessJwt'])
            ->get(self::BASE_URL . '/app.bsky.actor.getProfile', ['actor' => $did])
            ->json();

        return [
            'name'                => $profile['displayName'] ?? $resp['handle'],
            'username'            => $resp['handle'],
            'profile_picture'     => $profile['avatar'] ?? null,
            'provider_identifier' => $did,
            'access_token'        => $resp['accessJwt'],
            'refresh_token'       => $resp['refreshJwt'],
            // Bluesky accessJwt expires in ~2 hours; refresh proactively at 90 min
            'token_expiration'    => now()->addMinutes(90)->toDateTimeString(),
        ];
    }

    public function publish(Integration $integration, array $postData): array
    {
        $this->ensureFreshToken($integration);

        $record = [
            '$type'     => self::LEXICON_POST,
            'text'      => $postData['content'] ?? '',
            'createdAt' => now()->toIso8601String(),
        ];

        $resp = Http::withToken($integration->access_token)
            ->post(self::BASE_URL . '/' . self::CREATE_RECORD, [
                'repo'       => $integration->provider_identifier,
                'collection' => self::LEXICON_POST,
                'record'     => $record,
            ])
            ->throw()
            ->json();

        $rkey = explode('/', $resp['uri'])[4] ?? '';

        return [
            'uri' => $resp['uri'],
            'cid' => $resp['cid'],
            'url' => "https://bsky.app/profile/{$integration->username}/post/{$rkey}",
        ];
    }

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            return $integration;
        }

        $resp = Http::withToken($integration->refresh_token)
            ->post(self::BASE_URL . '/' . self::REFRESH_SESSION)
            ->throw()
            ->json();

        return tap($integration)->update([
            'access_token'     => $resp['accessJwt'],
            'refresh_token'    => $resp['refreshJwt'],
            'token_expiration' => now()->addMinutes(90)->toDateTimeString(),
        ]);
    }

    private function ensureFreshToken(Integration $integration): void
    {
        if ($integration->token_expiration && now()->gte($integration->token_expiration)) {
            $this->refreshToken($integration);
            $integration->refresh();
        }
    }
}
