<?php

namespace App\Integrations\Support;

use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * Instagram through Facebook Login for Business ("Unified login"), shared by
 * the posting, insights and DM connections. Meta apps created since 2026
 * can't use Instagram Login, so these connect through the Facebook dialog
 * with a configuration ID and call graph.facebook.com.
 *
 * The using class provides clientId(), clientSecret(), callbackUrl() and
 * identifier().
 */
trait InstagramUnifiedLogin
{
    /**
     * Permissions sent only when no config_id is set (classic Facebook Login);
     * with a config_id the configuration defines them.
     */
    protected function unifiedScopes(): string
    {
        return 'instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list,pages_read_engagement,business_management';
    }

    protected function unified(): bool
    {
        return filled($this->unifiedConfigId());
    }

    /**
     * The Facebook Login for Business configuration this card logs in with.
     * Each Instagram card can have its own (posting / Page Insights / DM), so
     * its login only asks for — and only re-targets — the permissions that
     * card uses. Falls back to the shared Instagram configuration.
     */
    protected function unifiedConfigId(): ?string
    {
        $id = config('services.instagram.config_id');

        return filled($id) ? (string) $id : null;
    }

    /**
     * Extra Meta dialog parameters. `prompt=login` makes Meta always show both
     * the Facebook and the Instagram login options (Unified Login with a
     * system-user configuration) instead of continuing as the Facebook user
     * already signed in.
     *
     * @return array<string,string>
     */
    protected function unifiedDialogExtras(): array
    {
        return [];
    }

    protected function unifiedGraphBase(): string
    {
        return 'https://graph.facebook.com/'.$this->graphVersion();
    }

    protected function graphVersion(): string
    {
        return (string) config('services.instagram.graph_version', 'v22.0');
    }

    /**
     * Code → user token → (long-lived) → every Instagram professional account
     * the person shared. Returns the first account as the connection payload,
     * with all of them under `_accounts` so the controller gives each its own
     * card.
     *
     * @return array<string,mixed>
     */
    protected function handleUnifiedCallback(string $code): array
    {
        $base = $this->unifiedGraphBase();

        $short = Http::timeout(30)->get($base.'/oauth/access_token', [
            'client_id'     => $this->clientId(),
            'client_secret' => $this->clientSecret(),
            'redirect_uri'  => $this->callbackUrl(),
            'code'          => $code,
        ])->throw()->json();

        $userToken = (string) ($short['access_token'] ?? '');
        if ($userToken === '') {
            throw new RuntimeException('Meta did not return an access token.');
        }
        $expiresIn = $short['expires_in'] ?? null;

        // Long-lived exchange applies to user tokens; a system-user or
        // non-expiring token is simply kept as it is.
        $long = Http::timeout(30)->get($base.'/oauth/access_token', [
            'grant_type'        => 'fb_exchange_token',
            'client_id'         => $this->clientId(),
            'client_secret'     => $this->clientSecret(),
            'fb_exchange_token' => $userToken,
        ]);
        if ($long->successful() && filled($long->json('access_token'))) {
            $userToken = (string) $long->json('access_token');
            $expiresIn = $long->json('expires_in');
        }

        $accounts = $this->discoverUnifiedAccounts($userToken);

        if ($accounts === []) {
            throw new RuntimeException(
                'No Instagram professional account was shared. Make sure the Instagram account is a Business or '
                .'Creator account, and select it when connecting (and, if Meta asks, its business portfolio or Facebook Page).'
            );
        }

        $userExpiry = $expiresIn ? now()->addSeconds((int) $expiresIn)->toDateTimeString() : null;

        $rows = array_map(fn (array $a) => [
            'name'                => $a['name'] ?: $a['username'] ?: $a['id'],
            'username'            => $a['username'] ?: $a['id'],
            'profile_picture'     => $a['picture'],
            'provider_identifier' => $a['id'],
            // A Page token derived from a long-lived user token doesn't expire,
            // and it's what Instagram messaging needs; fall back to the user token.
            'access_token'        => $a['page_token'] ?: $userToken,
            'token_expiration'    => $a['page_token'] ? null : $userExpiry,
            'additional_settings' => [
                'login'      => 'facebook',
                'page_id'    => $a['page_id'],
                'user_token' => $userToken,
            ],
        ], array_values($accounts));

        // A system-user token (Unified login) keeps every account ever shared
        // with the app ("Previously shared"), ticked in this login or not, so
        // the controller asks the user which of the new ones to add.
        return $rows[0] + ['_accounts' => $rows, '_system_user' => $this->lastTokenType === 'SYSTEM_USER'];
    }

    /** debug_token type of the last token passed to discoverUnifiedAccounts(). */
    protected ?string $lastTokenType = null;

    /**
     * Instagram accounts reachable with this token, keyed by IG user id:
     * 1. through the Pages the person shared (instagram_business_account);
     * 2. Meta's assigned_instagram_accounts list (accounts without a Page);
     * 3. the account ids in the grant's granular scopes.
     *
     * @return array<string, array{id:string,username:?string,name:?string,picture:?string,page_id:?string,page_token:?string}>
     */
    protected function discoverUnifiedAccounts(string $userToken): array
    {
        $base = $this->unifiedGraphBase();
        $out = [];
        $add = function (array $ig, ?string $pageId = null, ?string $pageToken = null) use (&$out) {
            $id = (string) ($ig['id'] ?? '');
            if ($id === '' || (isset($out[$id]) && $out[$id]['page_token'])) {
                return;
            }
            $out[$id] = [
                'id'         => $id,
                'username'   => $ig['username'] ?? null,
                'name'       => $ig['name'] ?? null,
                'picture'    => $ig['profile_picture_url'] ?? null,
                'page_id'    => $pageId,
                'page_token' => $pageToken,
            ];
        };

        $pages = Http::timeout(30)->get($base.'/me/accounts', [
            'fields'       => 'id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}',
            'limit'        => 100,
            'access_token' => $userToken,
        ]);
        foreach ($pages->json('data') ?? [] as $page) {
            if (! empty($page['instagram_business_account']['id'])) {
                $add($page['instagram_business_account'], (string) $page['id'], $page['access_token'] ?? null);
            }
        }

        $assigned = Http::timeout(30)->get($base.'/me/assigned_instagram_accounts', [
            'fields'       => 'id,username,name,profile_picture_url',
            'limit'        => 100,
            'access_token' => $userToken,
        ]);
        foreach ($assigned->json('data') ?? [] as $ig) {
            $add($ig);
        }

        $granted = [];
        $debug = Http::timeout(30)->get($base.'/debug_token', [
            'input_token'  => $userToken,
            'access_token' => $this->clientId().'|'.$this->clientSecret(),
        ]);
        $this->lastTokenType = $debug->json('data.type');
        foreach ($debug->json('data.granular_scopes') ?? [] as $scope) {
            if (str_starts_with((string) ($scope['scope'] ?? ''), 'instagram_')) {
                array_push($granted, ...array_map('strval', $scope['target_ids'] ?? []));
            }
        }
        foreach (array_diff(array_unique($granted), array_keys($out)) as $igId) {
            $ig = Http::timeout(30)->get($base.'/'.$igId, [
                'fields'       => 'id,username,name,profile_picture_url',
                'access_token' => $userToken,
            ]);
            if ($ig->successful()) {
                $add($ig->json());
            }
        }

        // Ids and counts only — never tokens — so a failed connect can be diagnosed.
        Log::info('instagram.unified.discovery', [
            'identifier'     => $this->identifier(),
            'pages'          => $pages->successful() ? count($pages->json('data') ?? []) : 'error: '.$pages->json('error.message'),
            'assigned'       => $assigned->successful() ? count($assigned->json('data') ?? []) : 'error: '.$assigned->json('error.message'),
            'granted_ig_ids' => array_values(array_unique($granted)),
            'token_type'     => $debug->json('data.type'),
            'found'          => array_map(fn ($a) => ['id' => $a['id'], 'username' => $a['username'], 'via_page' => (bool) $a['page_id']], array_values($out)),
        ]);

        return $out;
    }

    /**
     * Unified-login tokens: Page tokens don't expire (token_expiration null,
     * so the refresh job never selects them). A user-token connection is
     * re-extended with fb_exchange_token.
     */
    protected function refreshUnifiedToken(Integration $integration): Integration
    {
        $base = $this->unifiedGraphBase();
        $resp = Http::timeout(30)->get($base.'/oauth/access_token', [
            'grant_type'        => 'fb_exchange_token',
            'client_id'         => $this->clientId(),
            'client_secret'     => $this->clientSecret(),
            'fb_exchange_token' => $integration->access_token,
        ])->throw()->json();

        $settings = (array) $integration->additional_settings;
        $settings['user_token'] = $resp['access_token'] ?? $integration->access_token;

        $integration->update([
            'access_token'        => $resp['access_token'] ?? $integration->access_token,
            'token_expiration'    => isset($resp['expires_in']) ? now()->addSeconds((int) $resp['expires_in']) : null,
            'additional_settings' => $settings,
        ]);

        return $integration->fresh();
    }
}
