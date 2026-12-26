<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Session;

/**
 * TikTok PAID ADS connection via the Marketing API.
 *
 * This is intentionally a SEPARATE connection from the organic TikTokIntegration.
 * The two live on different TikTok platforms entirely and cannot share credentials:
 *
 *   organic  → developers.tiktok.com  → open.tiktokapis.com  (Login Kit, Content Posting)
 *   paid ads → business-api.tiktok.com/portal → business-api.tiktok.com (Marketing API)
 *
 * Mirrors MetaAdsIntegration: ads-only scopes, never publishes organic posts, and
 * stores the advertiser (ad) accounts the user authorized in additional_settings so
 * the campaign builder can pick which one to run on.
 *
 * Unlike Meta, TikTok's OAuth returns the authorized advertiser ids directly in the
 * token response, and its access tokens are long-lived (no expiry, no refresh flow).
 */
class TikTokAdsIntegration extends AbstractIntegration
{
    /**
     * Fields to hydrate for each authorized advertiser account.
     *
     * These are /advertiser/info/'s own field names, which differ from the ones
     * oauth2/advertiser/get/ returns: the account's name is `name` here, not
     * `advertiser_name`. TikTok rejects the whole call on any unknown field.
     */
    private const ADVERTISER_FIELDS = [
        'advertiser_id', 'name', 'status', 'currency',
        'timezone', 'country', 'display_timezone', 'role',
    ];

    public function identifier(): string
    {
        return 'tiktok_ads';
    }

    public function name(): string
    {
        return 'TikTok Ads';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/tiktok_ads';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('tiktok_ads_oauth_state', $state);

        // TikTok drives scope selection from the app's portal configuration rather
        // than a scope query param, so only app_id/state/redirect_uri are sent.
        return 'https://business-api.tiktok.com/portal/auth?'.http_build_query([
            'app_id'       => config('services.tiktok_ads.app_id'),
            'redirect_uri' => $this->callbackUrl(),
            'state'        => $state,
        ]);
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('tiktok_ads_oauth_state');
        if (! $expected || $expected !== ($params['state'] ?? null)) {
            abort(403, 'Invalid OAuth state.');
        }

        // TikTok returns the authorization code as auth_code (not "code").
        $authCode = $params['auth_code'] ?? $params['code'] ?? null;
        abort_if($authCode === null, 400, 'TikTok did not return an authorization code.');

        $data = $this->post('/oauth2/access_token/', [
            'app_id'     => config('services.tiktok_ads.app_id'),
            'secret'     => config('services.tiktok_ads.secret'),
            'auth_code'  => $authCode,
            'grant_type' => 'auth_code',
        ]);

        $token = $data['access_token'] ?? null;
        abort_if($token === null, 502, 'TikTok did not return an access token.');

        $adAccounts = $this->fetchAdAccounts($token);
        $primary    = $adAccounts[0] ?? null;

        return [
            // TikTok's ads OAuth has no "user" endpoint — the account is identified by
            // the advertisers it authorized, so name the connection after the first one.
            'name'                => $primary['name'] ?? 'TikTok Ads',
            'username'            => $primary['name'] ?? 'TikTok Ads',
            'profile_picture'     => null,
            'provider_identifier' => (string) ($primary['id'] ?? ($data['scope'][0] ?? 'tiktok_ads')),
            'access_token'        => $token,
            // Marketing API access tokens do not expire.
            'token_expiration'    => null,
            'additional_settings' => [
                'ad_accounts'            => $adAccounts,
                'selected_ad_account_id' => $primary['id'] ?? null,
                'scope'                  => $data['scope'] ?? [],
            ],
        ];
    }

    /** Ads connections never publish organic content. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException('TikTok Ads is a paid-ads connection and does not publish organic posts.');
    }

    /**
     * TikTok Marketing API tokens are long-lived and have no refresh grant, so this
     * only re-syncs the advertiser list (accounts can be added/revoked over time).
     */
    public function refreshToken(Integration $integration): Integration
    {
        $settings = $integration->additional_settings ?? [];
        $settings['ad_accounts'] = $this->fetchAdAccounts($integration->access_token);
        $settings['selected_ad_account_id'] ??= $settings['ad_accounts'][0]['id'] ?? null;

        $integration->additional_settings = $settings;
        $integration->save();

        return $integration;
    }

    /** Choose which advertiser account this connection runs campaigns on. */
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
     * Fetch the advertiser (ad) accounts this token is authorized for.
     *
     * Two calls: oauth2/advertiser/get/ lists the authorized ids, then
     * advertiser/info/ hydrates name/currency/status for display.
     *
     * Shaped to match MetaAdsIntegration::fetchAdAccounts so the frontend can treat
     * both providers identically.
     *
     * @return array<int,array{id:string,account_id:string,name:string,currency:?string,account_status:?int,timezone:?string,country:?string}>
     */
    public function fetchAdAccounts(string $token): array
    {
        $authorized = $this->get('/oauth2/advertiser/get/', [
            'app_id' => config('services.tiktok_ads.app_id'),
            'secret' => config('services.tiktok_ads.secret'),
        ], $token);

        $ids = collect($authorized['list'] ?? [])
            ->pluck('advertiser_id')
            ->filter()
            ->map(fn ($id) => (string) $id)
            ->values();

        if ($ids->isEmpty()) {
            return [];
        }

        $out = [];

        // advertiser/info/ caps at 100 ids per call.
        foreach ($ids->chunk(100) as $chunk) {
            $info = $this->get('/advertiser/info/', [
                'advertiser_ids' => $chunk->values()->all(),
                'fields'         => self::ADVERTISER_FIELDS,
            ], $token);

            foreach (($info['list'] ?? []) as $acct) {
                $id = (string) ($acct['advertiser_id'] ?? '');
                if ($id === '') {
                    continue;
                }

                $out[] = [
                    'id'             => $id,
                    'account_id'     => $id,
                    'name'           => (string) ($acct['name'] ?? $id),
                    'currency'       => $acct['currency'] ?? null,
                    'account_status' => $this->normalizeStatus($acct['status'] ?? null),
                    'timezone'       => $acct['timezone'] ?? $acct['display_timezone'] ?? null,
                    'country'        => $acct['country'] ?? null,
                ];
            }
        }

        return $out;
    }

    /**
     * Map TikTok's string status onto Meta's integer convention (1 = active), so the
     * shared frontend "is this account usable" check works for both providers.
     */
    private function normalizeStatus(?string $status): ?int
    {
        if ($status === null) {
            return null;
        }

        return in_array($status, ['STATUS_ENABLE', 'STATUS_ENABLED', 'ENABLE'], true) ? 1 : 2;
    }

    // ── Marketing API transport ─────────────────────────────────────────────

    /**
     * GET an open_api endpoint. Array/scalar query values are JSON-encoded, which is
     * how the Marketing API expects list and object filters.
     */
    private function get(string $path, array $query, string $token): array
    {
        $encoded = collect($query)
            ->map(fn ($v) => is_array($v) ? json_encode($v) : $v)
            ->all();

        $resp = Http::withHeaders(['Access-Token' => $token])
            ->get($this->apiUrl($path), $encoded)
            ->throw()
            ->json();

        return $this->unwrap($resp);
    }

    /** POST an open_api endpoint (JSON body, no auth header — credentials are in-body). */
    private function post(string $path, array $body, ?string $token = null): array
    {
        $request = $token !== null
            ? Http::withHeaders(['Access-Token' => $token])
            : Http::asJson();

        $resp = $request->post($this->apiUrl($path), $body)->throw()->json();

        return $this->unwrap($resp);
    }

    /**
     * The Marketing API always returns HTTP 200 and signals failure via a non-zero
     * body code, so errors must be unwrapped rather than left to ->throw().
     */
    private function unwrap(array $resp): array
    {
        $code = (int) ($resp['code'] ?? -1);

        if ($code !== 0) {
            $message = $resp['message'] ?? 'Unknown TikTok Marketing API error.';
            throw new \RuntimeException("TikTok Ads API error [{$code}]: {$message}");
        }

        return $resp['data'] ?? [];
    }

    private function apiUrl(string $path): string
    {
        return 'https://business-api.tiktok.com/open_api/'.$this->apiVersion().$path;
    }

    private function apiVersion(): string
    {
        $version = (string) config('services.tiktok_ads.api_version', 'v1.3');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
