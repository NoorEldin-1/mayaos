<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

/**
 * LinkedIn PAID ADS connection via the Marketing (Advertising) API.
 *
 * This is intentionally a SEPARATE connection from the organic LinkedInIntegration:
 * it requests only ads-related scopes (r_ads, rw_ads, r_ads_reporting) and never
 * publishes organic posts. Same LinkedIn app as organic by default (config
 * services.linkedin_ads.* falls back to the LinkedIn app credentials), but with the
 * "Advertising API" product enabled on the app.
 *
 * Mirrors MetaAdsIntegration / TikTokAdsIntegration: it stores the user's accessible
 * ad accounts in additional_settings so the campaign feature can pick which one to
 * run on. Tokens are 60-day; LinkedIn issues a refresh token (1 year) when the app
 * has refresh tokens enabled, and refreshToken() uses it when present.
 */
class LinkedInAdsIntegration extends AbstractIntegration
{
    /** Only the three ads scopes — nothing organic. */
    private const SCOPES = 'r_ads rw_ads r_ads_reporting';

    private const AUTH_URL  = 'https://www.linkedin.com/oauth/v2/authorization';
    private const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';

    public function identifier(): string
    {
        return 'linkedin_ads';
    }

    public function name(): string
    {
        return 'LinkedIn Ads';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/linkedin_ads';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('linkedin_ads_oauth_state', $state);

        return self::AUTH_URL.'?'.http_build_query([
            'response_type' => 'code',
            'client_id'     => config('services.linkedin_ads.client_id'),
            'redirect_uri'  => $this->callbackUrl(),
            'scope'         => self::SCOPES,
            'state'         => $state,
        ]);
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('linkedin_ads_oauth_state');
        if (! $expected || $expected !== ($params['state'] ?? null)) {
            abort(403, 'Invalid OAuth state.');
        }

        $resp = Http::asForm()->post(self::TOKEN_URL, [
            'grant_type'    => 'authorization_code',
            'code'          => $params['code'] ?? '',
            'redirect_uri'  => $this->callbackUrl(),
            'client_id'     => config('services.linkedin_ads.client_id'),
            'client_secret' => config('services.linkedin_ads.client_secret'),
        ])->throw()->json();

        $token = $resp['access_token'] ?? null;
        abort_if($token === null, 502, 'LinkedIn did not return an access token.');

        $adAccounts = $this->fetchAdAccounts($token);
        $primary    = $adAccounts[0] ?? null;

        return [
            // The ads scopes carry no profile access, so — like TikTok Ads — the
            // connection is named after the first ad account it can operate on.
            'name'                => $primary['name'] ?? 'LinkedIn Ads',
            'username'            => $primary['name'] ?? 'LinkedIn Ads',
            'profile_picture'     => null,
            'provider_identifier' => (string) ($primary['id'] ?? 'linkedin_ads'),
            'access_token'        => $token,
            'refresh_token'       => $resp['refresh_token'] ?? null,
            'token_expiration'    => isset($resp['expires_in'])
                ? now()->addSeconds($resp['expires_in'])->toDateTimeString()
                : null,
            'additional_settings' => [
                'ad_accounts'            => $adAccounts,
                'selected_ad_account_id' => $primary['id'] ?? null,
            ],
        ];
    }

    /** Ads connections never publish organic content. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException('LinkedIn Ads is a paid-ads connection and does not publish organic posts.');
    }

    public function refreshToken(Integration $integration): Integration
    {
        // Without a refresh token (app not enabled for them) only the advertiser
        // list can be re-synced; the 60-day token itself can't be renewed.
        if ($integration->refresh_token) {
            $resp = Http::asForm()->post(self::TOKEN_URL, [
                'grant_type'    => 'refresh_token',
                'refresh_token' => $integration->refresh_token,
                'client_id'     => config('services.linkedin_ads.client_id'),
                'client_secret' => config('services.linkedin_ads.client_secret'),
            ])->throw()->json();

            $integration->access_token  = $resp['access_token'] ?? $integration->access_token;
            $integration->refresh_token = $resp['refresh_token'] ?? $integration->refresh_token;
            $integration->token_expiration = isset($resp['expires_in'])
                ? now()->addSeconds($resp['expires_in'])->toDateTimeString()
                : $integration->token_expiration;
        }

        $settings = $integration->additional_settings ?? [];
        $settings['ad_accounts'] = $this->fetchAdAccounts($integration->access_token);
        $settings['selected_ad_account_id'] ??= $settings['ad_accounts'][0]['id'] ?? null;

        $integration->additional_settings = $settings;
        $integration->save();

        return $integration;
    }

    /** Choose which ad account this connection runs campaigns on. */
    public function selectAdAccount(Integration $integration, string $adAccountId): Integration
    {
        $settings = $integration->additional_settings ?? [];
        $exists   = collect($settings['ad_accounts'] ?? [])
            ->contains(fn (array $a) => (string) ($a['id'] ?? '') === $adAccountId);

        if (! $exists) {
            throw new \InvalidArgumentException('That ad account is not available for this connection.');
        }

        $settings['selected_ad_account_id'] = $adAccountId;
        $integration->update(['additional_settings' => $settings]);

        return $integration->fresh();
    }

    /**
     * Fetch the ad accounts this token can access.
     *
     * Shaped to match the Meta/TikTok providers so the frontend treats all three
     * paid-ads providers identically.
     *
     * @return array<int,array{id:string,account_id:string,name:string,currency:?string,account_status:?int}>
     */
    public function fetchAdAccounts(string $token): array
    {
        $resp = Http::withToken($token)
            ->withHeaders([
                'LinkedIn-Version'          => $this->apiVersion(),
                'X-Restli-Protocol-Version' => '2.0.0',
            ])
            ->get('https://api.linkedin.com/rest/adAccounts?q=search&pageSize=100')
            ->throw()
            ->json();

        return collect($resp['elements'] ?? [])
            ->map(fn (array $a) => [
                'id'         => (string) ($a['id'] ?? ''),
                'account_id' => (string) ($a['id'] ?? ''),
                'name'       => (string) ($a['name'] ?? ($a['id'] ?? '')),
                'currency'   => $a['currency'] ?? null,
                // Map onto Meta's integer convention (1 = usable), like TikTok does.
                'account_status' => ($a['status'] ?? null) === 'ACTIVE' ? 1 : 2,
            ])
            ->filter(fn (array $a) => $a['id'] !== '')
            ->values()
            ->all();
    }

    private function apiVersion(): string
    {
        return (string) config('services.linkedin_ads.api_version', '202606');
    }
}
