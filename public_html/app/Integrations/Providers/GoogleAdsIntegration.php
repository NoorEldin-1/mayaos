<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

/**
 * Google Ads PAID ADS connection (branded in-app as the "Google Ads Manager").
 *
 * This is intentionally a SEPARATE connection from the organic YouTubeIntegration
 * (uploads): it requests the Google Ads API scope only, never publishes organic
 * content, and stores the accessible Google Ads customer accounts in
 * additional_settings so the campaign builder can pick which one to run on. Same
 * relationship as meta_ads is to facebook/instagram.
 *
 * Unlike TikTok/Meta, Google Ads access tokens are short-lived (~1 hour) and MUST be
 * refreshed with a refresh_token, so this always requests offline access + forces the
 * consent screen (access_type=offline&prompt=consent) to guarantee a refresh_token is
 * issued on every connect.
 *
 * Every request against the Google Ads API needs three credentials at once: the
 * user's OAuth access token (Authorization: Bearer), the platform's own developer
 * token (developer-token header), and the platform's MCC customer id
 * (login-customer-id header) — see GoogleAdsService for where those are attached.
 */
class GoogleAdsIntegration extends AbstractIntegration
{
    private const AUTH_URL  = 'https://accounts.google.com/o/oauth2/v2/auth';
    private const TOKEN_URL = 'https://oauth2.googleapis.com/token';

    /** Read/write scope for the Google Ads API. */
    private const SCOPES = 'https://www.googleapis.com/auth/adwords';

    public function identifier(): string
    {
        return 'google_ads';
    }

    public function name(): string
    {
        return 'Google Ads';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/google_ads';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('google_ads_oauth_state', $state);

        return self::AUTH_URL.'?'.http_build_query([
            'client_id'              => config('services.google_ads.client_id'),
            'redirect_uri'           => $this->callbackUrl(),
            'response_type'          => 'code',
            'scope'                  => self::SCOPES,
            'state'                  => $state,
            // access_type=offline + prompt=consent guarantee a refresh_token is
            // returned on every connect, even for a user who authorized before —
            // without prompt=consent Google only issues one the very first time.
            'access_type'            => 'offline',
            'prompt'                 => 'consent',
            'include_granted_scopes' => 'true',
        ]);
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('google_ads_oauth_state');
        if (! $expected || $expected !== ($params['state'] ?? null)) {
            abort(403, 'Invalid OAuth state.');
        }

        $resp = Http::asForm()->post(self::TOKEN_URL, [
            'grant_type'    => 'authorization_code',
            'code'          => $params['code'] ?? '',
            'redirect_uri'  => $this->callbackUrl(),
            'client_id'     => config('services.google_ads.client_id'),
            'client_secret' => config('services.google_ads.client_secret'),
        ])->throw()->json();

        $token = $resp['access_token'] ?? null;
        abort_if($token === null, 502, 'Google did not return an access token.');
        abort_if(
            empty($resp['refresh_token']),
            502,
            'Google did not return a refresh token. Disconnect any prior Google Ads authorization for this '
            .'app in your Google Account permissions, then reconnect.',
        );

        $user = Http::withToken($token)
            ->get('https://www.googleapis.com/oauth2/v2/userinfo')
            ->json();

        $adAccounts = $this->fetchAdAccounts($token);
        $primary    = $adAccounts[0] ?? null;

        return [
            'name'                => $user['name'] ?? $primary['name'] ?? 'Google Ads',
            'username'            => $user['email'] ?? $primary['name'] ?? 'Google Ads',
            'profile_picture'     => $user['picture'] ?? null,
            'provider_identifier' => (string) ($user['id'] ?? $primary['id'] ?? 'google_ads'),
            'access_token'        => $token,
            'refresh_token'       => $resp['refresh_token'],
            'token_expiration'    => isset($resp['expires_in'])
                ? now()->addSeconds($resp['expires_in'])->toDateTimeString()
                : now()->addHour()->toDateTimeString(),
            'additional_settings' => [
                'ad_accounts'            => $adAccounts,
                'selected_ad_account_id' => $primary['id'] ?? null,
            ],
        ];
    }

    /** Ads connections never publish organic content. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException('Google Ads is a paid-ads connection and does not publish organic posts.');
    }

    /**
     * Google Ads access tokens expire in ~1 hour and MUST be refreshed with the
     * refresh_token — there is no long-lived alternative like TikTok's.
     */
    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->refresh_token) {
            throw new \RuntimeException('This Google Ads connection has no refresh token. Reconnect Google Ads.');
        }

        $resp = Http::asForm()->post(self::TOKEN_URL, [
            'grant_type'    => 'refresh_token',
            'refresh_token' => $integration->refresh_token,
            'client_id'     => config('services.google_ads.client_id'),
            'client_secret' => config('services.google_ads.client_secret'),
        ])->throw()->json();

        $integration->access_token     = $resp['access_token'] ?? $integration->access_token;
        $integration->token_expiration = isset($resp['expires_in'])
            ? now()->addSeconds($resp['expires_in'])->toDateTimeString()
            : now()->addHour()->toDateTimeString();

        // Google normally does not reissue a refresh_token on refresh, but keep the
        // new one if it ever does.
        if (! empty($resp['refresh_token'])) {
            $integration->refresh_token = $resp['refresh_token'];
        }

        $settings = $integration->additional_settings ?? [];
        $settings['ad_accounts'] = $this->fetchAdAccounts($integration->access_token);
        $settings['selected_ad_account_id'] ??= $settings['ad_accounts'][0]['id'] ?? null;
        $integration->additional_settings = $settings;

        $integration->save();

        return $integration;
    }

    /**
     * A fresh access token for this connection — refreshes proactively when the
     * stored token is at or past expiry, so callers never have to think about it.
     */
    public function ensureFreshToken(Integration $integration): Integration
    {
        if ($integration->token_expiration === null || ! $integration->token_expiration->isFuture()) {
            return $this->refreshToken($integration);
        }

        return $integration;
    }

    /** Choose which Google Ads customer account this connection runs campaigns on. */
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
     * Fetch the Google Ads customer accounts this token can access.
     *
     * Two calls: customers:listAccessibleCustomers lists the bare resource names,
     * then a GAQL `customer` query per id hydrates name/currency/status for display.
     * Shaped to match MetaAdsIntegration::fetchAdAccounts so the frontend can treat
     * all ads providers identically.
     *
     * @return array<int,array{id:string,account_id:string,name:string,currency:?string,account_status:?int,timezone:?string,country:?string}>
     */
    public function fetchAdAccounts(string $token): array
    {
        $version = $this->apiVersion();

        $listResp = Http::withToken($token)
            ->withHeaders($this->headers())
            ->get("https://googleads.googleapis.com/{$version}/customers:listAccessibleCustomers")
            ->throw()
            ->json();

        $ids = collect($listResp['resourceNames'] ?? [])
            ->map(fn ($name) => last(explode('/', (string) $name)))
            ->filter()
            ->values();

        if ($ids->isEmpty()) {
            return [];
        }

        $out = [];

        foreach ($ids as $customerId) {
            try {
                $resp = Http::withToken($token)
                    ->withHeaders($this->headers())
                    ->post("https://googleads.googleapis.com/{$version}/customers/{$customerId}/googleAds:search", [
                        'query' => 'SELECT customer.id, customer.descriptive_name, customer.currency_code, '
                            .'customer.time_zone, customer.status FROM customer LIMIT 1',
                    ])
                    ->json();
            } catch (\Throwable) {
                continue;
            }

            $row = $resp['results'][0]['customer'] ?? null;
            if ($row === null) {
                continue;
            }

            $out[] = [
                'id'             => (string) $customerId,
                'account_id'     => (string) $customerId,
                'name'           => (string) ($row['descriptiveName'] ?? $customerId),
                'currency'       => $row['currencyCode'] ?? null,
                'account_status' => ($row['status'] ?? null) === 'ENABLED' ? 1 : 2,
                'timezone'       => $row['timeZone'] ?? null,
                'country'        => null,
            ];
        }

        return $out;
    }

    /** The three headers every Google Ads API call needs alongside the bearer token. */
    private function headers(): array
    {
        return array_filter([
            'developer-token'    => config('services.google_ads.developer_token'),
            'login-customer-id'  => $this->digitsOnly((string) config('services.google_ads.login_customer_id')),
        ]);
    }

    private function digitsOnly(string $value): ?string
    {
        $digits = preg_replace('/\D/', '', $value);

        return $digits === '' ? null : $digits;
    }

    private function apiVersion(): string
    {
        $version = (string) config('services.google_ads.api_version', 'v20');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
