<?php

namespace App\Integrations\Providers;

use App\Models\Integration;
use App\Integrations\Support\XAdsMcp;

/**
 * X (Twitter) PAID ADS connection via the X Ads API (ads-api.x.com).
 *
 * Runs on its OWN X developer app (TWITTER_ADS_CLIENT_ID), the one granted Ads
 * API access. X keeps one live OAuth 2.0 grant per (app, X user), so sharing the
 * posting app would make an ads login revoke the posting connection's tokens.
 *
 * Ads data goes through X's Ads MCP server (App\Integrations\Support\XAdsMcp):
 * the console's "Ads Starter" plan is MCP-only and the REST Ads API returns 403.
 *
 * Auth is OAuth 2.0 user context with the ads.read / ads.write scopes — X has
 * disabled OAuth 1.0a for new apps and retires it on 2027-03-31. Access tokens
 * live ~2 hours and refresh tokens are single-use; TwitterIntegration's
 * refreshToken() serializes refreshes and TwitterAdsService refreshes on demand.
 *
 * Mirrors LinkedInAdsIntegration: the accessible ad accounts are stored in
 * additional_settings so campaigns can pick which one to run on.
 */
class TwitterAdsIntegration extends TwitterIntegration
{
    public function identifier(): string
    {
        return 'twitter_ads';
    }

    public function name(): string
    {
        return 'X (Twitter) Ads';
    }

    protected function clientId(): ?string
    {
        return config('services.twitter_ads.client_id');
    }

    protected function clientSecret(): ?string
    {
        return config('services.twitter_ads.client_secret');
    }

    /** users.read/tweet.read identify the account and list its posts to promote. */
    protected function oauthScopes(): string
    {
        return 'tweet.read users.read ads.read ads.write offline.access';
    }

    public function handleCallback(array $params): array
    {
        $data = parent::handleCallback($params);

        [$accounts, $error] = $this->tryFetchAdAccounts((string) $data['access_token']);

        $data['additional_settings'] = [
            'ad_accounts'            => $accounts,
            'selected_ad_account_id' => $accounts[0]['id'] ?? null,
            // Kept so the Ads Manager can explain an empty list (e.g. the app's
            // Ads API access is still pending) instead of failing the connect.
            'ads_api_error'          => $error,
        ];

        return $data;
    }

    /** Ads connections never publish organic content. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException('X (Twitter) Ads is a paid-ads connection and does not publish organic posts.');
    }

    /** Re-read the ad accounts this connection can operate on. */
    public function syncAdAccounts(Integration $integration): Integration
    {
        [$accounts, $error] = $this->tryFetchAdAccounts((string) $integration->access_token);

        $settings = $integration->additional_settings ?? [];
        if ($error === null) {
            $settings['ad_accounts'] = $accounts;
            $ids = array_column($accounts, 'id');
            if (! in_array($settings['selected_ad_account_id'] ?? null, $ids, true)) {
                $settings['selected_ad_account_id'] = $accounts[0]['id'] ?? null;
            }
        }
        $settings['ads_api_error'] = $error;

        $integration->update(['additional_settings' => $settings]);

        return $integration->fresh();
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
     * @return array{0: array<int,array<string,mixed>>, 1: ?string}
     */
    private function tryFetchAdAccounts(string $token): array
    {
        try {
            return [$this->fetchAdAccounts($token), null];
        } catch (\Throwable $e) {
            return [[], $e->getMessage()];
        }
    }

    /**
     * Ad accounts this token can access, shaped like the other ads providers
     * (account_status 1 = usable, Meta's convention). Read through X's Ads MCP
     * server: the "Ads Starter" plan does not open the REST Ads API.
     *
     * @return array<int,array{id:string,account_id:string,name:string,currency:?string,timezone:?string,account_status:int}>
     */
    public function fetchAdAccounts(string $token): array
    {
        $accounts = [];
        $cursor   = null;
        $pages    = 0;

        do {
            $resp = XAdsMcp::call($token, 'list_ads_accounts', array_filter(['count' => 200, 'cursor' => $cursor]));

            foreach ((array) ($resp['data'] ?? []) as $a) {
                if (! empty($a['deleted'])) {
                    continue;
                }
                $accounts[] = [
                    'id'             => (string) $a['id'],
                    'account_id'     => (string) $a['id'],
                    'name'           => (string) ($a['name'] ?? $a['id']),
                    'currency'       => null,
                    'timezone'       => $a['timezone'] ?? null,
                    'country_code'   => $a['country_code'] ?? null,
                    'account_status' => ($a['approval_status'] ?? '') === 'ACCEPTED' ? 1 : 2,
                ];
            }

            $cursor = $resp['next_cursor'] ?? null;
        } while ($cursor && ++$pages < 10);

        // Currency lives on the account's funding instruments.
        foreach ($accounts as $i => $a) {
            try {
                $fi    = XAdsMcp::call($token, 'list_funding_instruments', ['account_id' => $a['id'], 'count' => 50]);
                $first = collect((array) ($fi['data'] ?? []))->first(fn ($f) => empty($f['deleted']));
                $accounts[$i]['currency'] = $first['currency'] ?? null;
            } catch (\Throwable) {
                // Currency is cosmetic.
            }
        }

        return $accounts;
    }

    public function adsBaseUrl(): string
    {
        return 'https://ads-api.x.com/'.config('services.twitter_ads.api_version', '12');
    }
}
