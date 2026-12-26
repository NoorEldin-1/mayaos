<?php

namespace App\Integrations\Providers;

use App\Integrations\Support\MetaLoginDialog;
use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

/**
 * Meta (Facebook/Instagram/Threads) PAID ADS connection via the Marketing API.
 *
 * This is intentionally a SEPARATE connection from the organic Facebook provider:
 * it requests only ads-related scopes (ads_management, ads_read, business_management)
 * and never publishes organic posts. It stores the user's accessible ad accounts in
 * additional_settings so the campaign builder can pick which one to run on.
 *
 * Same Meta app as organic by default (config services.meta_ads.* falls back to the
 * Facebook app credentials), but with the Marketing API "Create and manage ads" use
 * case enabled on the app.
 */
class MetaAdsIntegration extends AbstractIntegration
{
    /** Only the three ads scopes — nothing organic. */
    private const SCOPES = 'ads_management,ads_read,business_management';

    public function identifier(): string
    {
        return 'meta_ads';
    }

    public function name(): string
    {
        return 'Meta Ads';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/meta_ads';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('meta_ads_oauth_state', $state);

        return $this->authUrl().'?'.MetaLoginDialog::query(
            (string) config('services.meta_ads.client_id'),
            $this->callbackUrl(),
            $state,
            self::SCOPES,
            config('services.meta_ads.config_id'),
        );
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('meta_ads_oauth_state');
        if (! $expected || $expected !== ($params['state'] ?? null)) {
            abort(403, 'Invalid OAuth state.');
        }

        // Short-lived token
        $short = Http::get($this->graphUrl('/oauth/access_token'), [
            'client_id'     => config('services.meta_ads.client_id'),
            'client_secret' => config('services.meta_ads.client_secret'),
            'redirect_uri'  => $this->callbackUrl(),
            'code'          => $params['code'],
        ])->throw()->json();

        // Extend to long-lived (60 days)
        $long = Http::get($this->graphUrl('/oauth/access_token'), [
            'grant_type'        => 'fb_exchange_token',
            'client_id'         => config('services.meta_ads.client_id'),
            'client_secret'     => config('services.meta_ads.client_secret'),
            'fb_exchange_token' => $short['access_token'],
        ])->throw()->json();

        $token = $long['access_token'];

        $user = Http::get($this->graphUrl('/me'), [
            'fields'       => 'id,name,picture',
            'access_token' => $token,
        ])->throw()->json();

        $adAccounts = $this->fetchAdAccounts($token);

        return [
            'name'                => $user['name'] ?? 'Meta Ads',
            'username'            => $user['name'] ?? 'Meta Ads',
            'profile_picture'     => $user['picture']['data']['url'] ?? null,
            'provider_identifier' => $user['id'],
            'access_token'        => $token,
            'token_expiration'    => isset($long['expires_in'])
                ? now()->addSeconds($long['expires_in'])->toDateTimeString()
                : null,
            'additional_settings' => [
                'ad_accounts'           => $adAccounts,
                'selected_ad_account_id' => $adAccounts[0]['id'] ?? null,
            ],
        ];
    }

    /** Ads connections never publish organic content. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException('Meta Ads is a paid-ads connection and does not publish organic posts.');
    }

    public function refreshToken(Integration $integration): Integration
    {
        $resp = Http::get($this->graphUrl('/oauth/access_token'), [
            'grant_type'        => 'fb_exchange_token',
            'client_id'         => config('services.meta_ads.client_id'),
            'client_secret'     => config('services.meta_ads.client_secret'),
            'fb_exchange_token' => $integration->access_token,
        ])->throw()->json();

        $token    = $resp['access_token'];
        $settings = $integration->additional_settings ?? [];
        $settings['ad_accounts'] = $this->fetchAdAccounts($token);
        $settings['selected_ad_account_id'] ??= $settings['ad_accounts'][0]['id'] ?? null;

        $integration->access_token     = $token;
        $integration->token_expiration = isset($resp['expires_in'])
            ? now()->addSeconds($resp['expires_in'])->toDateTimeString()
            : null;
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
     * Fetch the user's accessible ad accounts (paginated).
     *
     * @return array<int,array{id:string,account_id:string,name:string,currency:?string,account_status:?int}>
     */
    public function fetchAdAccounts(string $token): array
    {
        $out   = [];
        $url   = $this->graphUrl('/me/adaccounts');
        $query = [
            'fields'       => 'name,account_id,account_status,currency',
            'access_token' => $token,
            'limit'        => 200,
        ];

        while ($url) {
            $resp = Http::get($url, $query)->json();
            foreach (($resp['data'] ?? []) as $acct) {
                $out[] = [
                    'id'             => (string) ($acct['id'] ?? ''),
                    'account_id'     => (string) ($acct['account_id'] ?? ''),
                    'name'           => (string) ($acct['name'] ?? ''),
                    'currency'       => $acct['currency'] ?? null,
                    'account_status' => isset($acct['account_status']) ? (int) $acct['account_status'] : null,
                ];
            }
            $url   = $resp['paging']['next'] ?? null;
            $query = [];
        }

        return $out;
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
        $version = (string) config('services.meta_ads.graph_version', 'v22.0');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
