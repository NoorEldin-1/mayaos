<?php

namespace App\Integrations\Providers;

use App\Integrations\Support\MetaLoginDialog;
use App\Integrations\Support\MetaSystemUser;
use App\Integrations\AbstractIntegration;
use App\Integrations\Contracts\MessagingProvider;
use App\Models\Conversation;
use App\Models\Integration;
use App\Models\Post;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Session;

/**
 * Messenger inbox connection — a SEPARATE, standalone connection from the organic
 * `facebook` publishing provider. It requests only messaging scopes, stores the
 * selected Page's token, subscribes that Page to our webhook, and is used solely
 * by the Omnichannel inbox (never appears as an organic posting channel).
 */
class MessengerIntegration extends AbstractIntegration implements MessagingProvider
{
    /**
     * Only what this provider actually calls: page discovery (/me/accounts),
     * webhook subscription (/{page}/subscribed_apps) and messaging
     * (/{page}/messages, /{PSID} profile). No business_management — requesting
     * unused permissions only widens App Review.
     */
    private const SCOPES = 'pages_show_list,pages_messaging,pages_manage_metadata,pages_read_engagement';

    public function identifier(): string
    {
        return 'messenger';
    }

    public function name(): string
    {
        return 'Messenger';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/messenger';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('messenger_oauth_state', $state);

        return $this->authUrl().'?'.MetaLoginDialog::query(
            (string) config('services.messenger.client_id'),
            $this->callbackUrl(),
            $state,
            self::SCOPES,
            config('services.messenger.config_id'),
        );
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('messenger_oauth_state');
        if (! $expected || $expected !== ($params['state'] ?? null)) {
            abort(403, 'Invalid OAuth state.');
        }

        $short = Http::get($this->graphUrl('/oauth/access_token'), [
            'client_id'     => config('services.messenger.client_id'),
            'client_secret' => config('services.messenger.client_secret'),
            'redirect_uri'  => $this->callbackUrl(),
            'code'          => $params['code'],
        ])->throw()->json();

        // System-user configuration: one card per Page the user chooses (the
        // controller asks), each subscribed in afterCardSaved().
        $appToken = config('services.messenger.client_id').'|'.config('services.messenger.client_secret');
        if (MetaSystemUser::tokenType($this->graphUrl(), (string) $short['access_token'], $appToken) === 'SYSTEM_USER') {
            return $this->systemUserPages((string) $short['access_token']);
        }

        $long = Http::get($this->graphUrl('/oauth/access_token'), [
            'grant_type'        => 'fb_exchange_token',
            'client_id'         => config('services.messenger.client_id'),
            'client_secret'     => config('services.messenger.client_secret'),
            'fb_exchange_token' => $short['access_token'],
        ])->throw()->json();

        $userToken = $long['access_token'];
        $pages     = $this->discoverPages($userToken);

        if ($pages === []) {
            throw new \RuntimeException('No Facebook Page found. You must be an admin of a Page to connect Messenger.');
        }

        // Under the New Pages Experience the user grants messaging per-Page, so
        // an account with many Pages may have authorised only one. Honour that
        // choice — picking any other Page yields a token that cannot subscribe
        // to webhooks or send messages.
        $granted = $this->grantedPageIds($userToken);
        $usable  = $granted === []
            ? $pages
            : array_values(array_filter(
                $pages,
                fn (array $p) => in_array((string) ($p['id'] ?? ''), $granted, true),
            ));

        if ($usable === []) {
            throw new \RuntimeException(
                'You did not grant messaging access to any Page. Reconnect and tick the Page you want to receive messages for.'
            );
        }

        // One card per granted Page. Meta makes a same-account login re-tick
        // the Pages already connected, so connecting Page B arrives with Page A
        // too: the controller refreshes A's existing card in place and creates
        // B's — rather than (as before) only ever taking the first Page.
        $rows = [];
        foreach ($usable as $page) {
            $pageId    = (string) $page['id'];
            $pageToken = (string) $page['access_token'];

            // Subscribe this Page to our app's webhook so its incoming messages
            // start arriving at /webhooks/meta.
            $this->subscribePage($pageId, $pageToken);

            $rows[] = [
                'name'                => $page['name'] ?? 'Messenger',
                'username'            => $pageId,
                'profile_picture'     => data_get($page, 'picture.data.url'),
                // The webhook routes events by entry.id = Page id, so that's our identifier.
                'provider_identifier' => $pageId,
                // Store the PAGE token — it's what sends messages and reads profiles.
                'access_token'        => $pageToken,
                'token_expiration'    => null, // Page tokens from a long-lived user token don't expire.
                'additional_settings' => [
                    'user_token'       => $userToken,
                    // Only the Pages messaging was actually granted for — the others
                    // cannot send or receive, so they must not be selectable.
                    'pages'            => $usable,
                    'selected_page_id' => $pageId,
                ],
            ];
        }

        return $rows[0] + ['_accounts' => $rows];
    }

    /**
     * One row per Page the system user can reach, keyed by Page id (what the
     * webhook routes on), holding that Page's own token. Nothing is subscribed
     * yet: only the Pages the user picks get a card and a subscription.
     *
     * @return array<string,mixed>
     */
    private function systemUserPages(string $token): array
    {
        $pages = MetaSystemUser::pages($this->graphUrl(), $token);

        if ($pages === []) {
            throw new \RuntimeException(
                'No Facebook Page was shared. Connect again and select your Page. '
                .'With this login Meta only lists Pages that belong to a business portfolio.'
            );
        }

        $rows = array_map(fn (array $page) => [
            'name'                => (string) ($page['name'] ?? 'Messenger'),
            'username'            => $page['id'],
            'profile_picture'     => data_get($page, 'picture.data.url'),
            'provider_identifier' => $page['id'],
            'access_token'        => $page['access_token'],
            'token_expiration'    => null,
            'additional_settings' => [
                'login'            => 'system_user',
                'user_token'       => $token,
                'pages'            => [$page],
                'selected_page_id' => $page['id'],
            ],
        ], $pages);

        return $rows[0] + ['_accounts' => $rows, '_system_user' => true];
    }

    /**
     * Called by IntegrationController after a card is created or refreshed:
     * system-user cards subscribe their Page to the webhook here, once chosen.
     */
    public function afterCardSaved(Integration $integration): void
    {
        if (data_get($integration->additional_settings, 'login') !== 'system_user') {
            return;
        }

        try {
            $this->subscribePage((string) $integration->provider_identifier, (string) $integration->access_token);
        } catch (\Throwable $e) {
            // Logged at error level: a Page that isn't subscribed receives nothing.
            Log::error('messenger.subscribe_failed', ['page' => $integration->provider_identifier, 'error' => $e->getMessage()]);
        }
    }

    /**
     * The Send API carries either text or one attachment per message, so a
     * captioned attachment goes out as attachment-then-text — the same pair of
     * messages the Messenger app itself produces. Any failure short-circuits and
     * is reported, so a half-sent caption is never silently swallowed.
     */
    public function sendMessage(Integration $integration, Conversation $conversation, array $payload): array
    {
        $last = null;

        foreach ((array) ($payload['attachments'] ?? []) as $attachment) {
            if (empty($attachment['url'])) {
                continue;
            }

            $last = $this->deliver($integration, $conversation, ['attachment' => [
                'type'    => $attachment['kind'] ?? 'file',
                'payload' => ['url' => $attachment['url'], 'is_reusable' => true],
            ]]);

            if ($last['status'] === 'failed') {
                return $last;
            }
        }

        if (! empty($payload['body'])) {
            $last = $this->deliver($integration, $conversation, ['text' => (string) $payload['body']]);
        }

        return $last ?? [
            'provider_message_id' => null,
            'status'              => 'failed',
            'error'               => 'Nothing to send.',
        ];
    }

    /** @param array<string,mixed> $message */
    private function deliver(Integration $integration, Conversation $conversation, array $message): array
    {
        $resp = Http::post($this->graphUrl('/'.$integration->provider_identifier.'/messages'), [
            'recipient'      => ['id' => $conversation->contact_id],
            'messaging_type' => 'RESPONSE',
            'message'        => $message,
            'access_token'   => $integration->access_token,
        ]);

        if ($resp->failed()) {
            return [
                'provider_message_id' => null,
                'status'              => 'failed',
                'error'               => data_get($resp->json(), 'error.message', 'Send failed.'),
            ];
        }

        return [
            'provider_message_id' => $resp->json()['message_id'] ?? null,
            'status'              => 'sent',
            'error'               => null,
        ];
    }

    public function sendTypingIndicator(Integration $integration, Conversation $conversation, bool $isTyping): void
    {
        try {
            Http::post($this->graphUrl('/'.$integration->provider_identifier.'/messages'), [
                'recipient'     => ['id' => $conversation->contact_id],
                'sender_action' => $isTyping ? 'typing_on' : 'typing_off',
                'access_token'  => $integration->access_token,
            ]);
        } catch (\Throwable $e) {
            // Cosmetic only — never let it disrupt composing.
        }
    }

    /**
     * Resolve the sender's real name.
     *
     * The User Profile API (/{PSID}) is the richest source but Meta blocks it
     * until pages_messaging has Advanced Access, so fall back to the Page's
     * conversations edge, which exposes participant names with Standard Access.
     */
    public function fetchContactProfile(Integration $integration, string $contactId): array
    {
        $resp = Http::get($this->graphUrl("/{$contactId}"), [
            'fields'       => 'name,profile_pic',
            'access_token' => $integration->access_token,
        ]);

        if ($resp->successful()) {
            $data = $resp->json();

            return [
                'name'   => $data['name'] ?? null,
                'avatar' => $data['profile_pic'] ?? null,
            ];
        }

        Log::info('messenger.profile_api_unavailable', [
            'error' => data_get($resp->json(), 'error.message'),
        ]);

        return ['name' => $this->nameFromConversations($integration, $contactId), 'avatar' => null];
    }

    /** Participant name for a PSID, via the Page's conversations edge. */
    private function nameFromConversations(Integration $integration, string $contactId): ?string
    {
        $resp = Http::get($this->graphUrl('/'.$integration->provider_identifier.'/conversations'), [
            'fields'       => 'participants',
            'user_id'      => $contactId,
            'access_token' => $integration->access_token,
        ]);

        if ($resp->failed()) {
            return null;
        }

        foreach (data_get($resp->json(), 'data', []) as $conversation) {
            foreach (data_get($conversation, 'participants.data', []) as $participant) {
                if ((string) ($participant['id'] ?? '') === $contactId) {
                    return $participant['name'] ?? null;
                }
            }
        }

        return null;
    }

    public function refreshToken(Integration $integration): Integration
    {
        $settings  = $integration->additional_settings ?? [];
        $userToken = $settings['user_token'] ?? null;
        // System-user tokens never expire and can't be exchanged.
        if (! $userToken || ($settings['login'] ?? null) === 'system_user') {
            return $integration;
        }

        $resp = Http::get($this->graphUrl('/oauth/access_token'), [
            'grant_type'        => 'fb_exchange_token',
            'client_id'         => config('services.messenger.client_id'),
            'client_secret'     => config('services.messenger.client_secret'),
            'fb_exchange_token' => $userToken,
        ])->throw()->json();

        $newUserToken     = $resp['access_token'];
        $pages            = $this->discoverPages($newUserToken);
        $page             = collect($pages)->firstWhere('id', $integration->provider_identifier) ?? ($pages[0] ?? null);

        if ($page) {
            $integration->access_token          = (string) $page['access_token'];
            $integration->provider_identifier   = (string) $page['id'];
        }
        $settings['user_token'] = $newUserToken;
        $settings['pages']      = $pages;
        $integration->additional_settings = $settings;
        $integration->save();

        return $integration;
    }

    /** Messaging connection — never publishes organic posts. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException('Messenger is a messaging connection and does not publish posts.');
    }

    /**
     * Stop Meta delivering this Page's messages to our webhook.
     *
     * The token goes in the Authorization header: Graph ignores body params on
     * DELETE, so passing it as data silently unauthenticates the call.
     */
    public function disconnect(Integration $integration): void
    {
        try {
            $resp = Http::withToken($integration->access_token)
                ->delete($this->graphUrl('/'.$integration->provider_identifier.'/subscribed_apps'));

            if ($resp->failed()) {
                Log::warning('messenger.unsubscribe_failed', [
                    'page'  => $integration->provider_identifier,
                    'error' => data_get($resp->json(), 'error.message', 'HTTP '.$resp->status()),
                ]);
            }
        } catch (\Throwable $e) {
            Log::warning('messenger.unsubscribe_failed', [
                'page'  => $integration->provider_identifier,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Subscribe the Page to this app's webhook. Without it Meta never delivers
     * the Page's messages, so a failure here means a connection that silently
     * receives nothing — fail loudly rather than store a dead connection.
     */
    private function subscribePage(string $pageId, string $pageToken): void
    {
        $resp = Http::post($this->graphUrl("/{$pageId}/subscribed_apps"), [
            'subscribed_fields' => 'messages,messaging_postbacks,message_reads',
            'access_token'      => $pageToken,
        ]);

        if ($resp->failed()) {
            $reason = data_get($resp->json(), 'error.message', 'unknown error');
            Log::warning('messenger.subscribe_failed', ['page' => $pageId, 'error' => $reason]);

            throw new \RuntimeException(
                "Could not subscribe this Page to message notifications: {$reason}"
            );
        }
    }

    /**
     * Page IDs the user actually granted messaging access to, read from the
     * token's granular_scopes (New Pages Experience grants are per-Page).
     *
     * @return array<int,string>
     */
    private function grantedPageIds(string $userToken): array
    {
        $debug = Http::get($this->graphUrl('/debug_token'), [
            'input_token'  => $userToken,
            'access_token' => config('services.messenger.client_id').'|'.config('services.messenger.client_secret'),
        ])->json();

        $ids = [];
        foreach (data_get($debug, 'data.granular_scopes', []) as $scope) {
            if (($scope['scope'] ?? '') !== 'pages_messaging') {
                continue;
            }
            foreach (($scope['target_ids'] ?? []) as $targetId) {
                $ids[(string) $targetId] = true;
            }
        }

        // Numeric-string array keys become ints in PHP — cast back so strict
        // comparisons against the string Page ids actually match.
        return array_map('strval', array_keys($ids));
    }

    /** @return array<int,array<string,mixed>> */
    private function discoverPages(string $userToken): array
    {
        $pages = [];
        $url   = $this->graphUrl('/me/accounts');
        $query = ['fields' => 'id,name,access_token,picture', 'access_token' => $userToken, 'limit' => 100];

        while ($url) {
            $resp = Http::get($url, $query)->json();
            foreach (($resp['data'] ?? []) as $page) {
                $id = (string) ($page['id'] ?? '');
                if ($id !== '') {
                    $pages[$id] = $page;
                }
            }
            $url   = $resp['paging']['next'] ?? null;
            $query = [];
        }

        // New Pages Experience: /me/accounts can return empty even after a
        // successful grant (verified live 2026-07-29 — Meta confirmed the
        // connection while this list came back []). The granted Page ids then
        // live only in the token's granular_scopes; resolve them directly.
        // Reading the Page node this way requires pages_read_engagement.
        foreach ($this->grantedPageIds($userToken) as $pageId) {
            if (isset($pages[$pageId])) {
                continue;
            }

            $resp = Http::get($this->graphUrl("/{$pageId}"), [
                'fields'       => 'id,name,access_token,picture',
                'access_token' => $userToken,
            ]);
            $page = $resp->json();

            if (! empty($page['access_token'])) {
                $pages[(string) $page['id']] = $page;
            } else {
                Log::warning('messenger.page_token_unavailable', [
                    'page'   => $pageId,
                    'status' => $resp->status(),
                    'error'  => data_get($page, 'error.message'),
                ]);
            }
        }

        return array_values($pages);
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
        $version = (string) config('services.messenger.graph_version', 'v22.0');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
