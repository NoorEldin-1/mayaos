<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Integrations\Contracts\MessagingProvider;
use App\Integrations\Support\InstagramUnifiedLogin;
use App\Integrations\Support\MetaLoginDialog;
use App\Models\Conversation;
use App\Models\Integration;
use App\Models\Post;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Session;
use RuntimeException;

/**
 * Instagram DM inbox connection — a SEPARATE, standalone connection from the
 * organic `instagram` publishing provider. Uses Instagram Login (business) and
 * requests only messaging scopes. Used solely by the Omnichannel inbox.
 */
class InstagramDmIntegration extends AbstractIntegration implements MessagingProvider
{
    use InstagramUnifiedLogin;

    private const AUTH_URL   = 'https://www.instagram.com/oauth/authorize';
    private const TOKEN_URL  = 'https://api.instagram.com/oauth/access_token';
    private const GRAPH_ROOT = 'https://graph.instagram.com';
    private const GRAPH_BASE = 'https://graph.instagram.com/v22.0';

    public function identifier(): string
    {
        return 'instagram_dm';
    }

    public function name(): string
    {
        return 'Instagram DM';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/instagram_dm';
    }

    public function redirectUrl(): string
    {
        $state = bin2hex(random_bytes(16));
        Session::put('instagram_dm_oauth_state', $state);

        if ($this->unified()) {
            return 'https://www.facebook.com/'.$this->graphVersion().'/dialog/oauth?'.MetaLoginDialog::query(
                $this->clientId(),
                $this->callbackUrl(),
                $state,
                $this->unifiedScopes(),
                $this->unifiedConfigId(),
                $this->unifiedDialogExtras(),
            );
        }

        return self::AUTH_URL.'?'.http_build_query([
            'client_id'     => $this->clientId(),
            'redirect_uri'  => $this->callbackUrl(),
            'scope'         => 'instagram_business_basic,instagram_business_manage_messages',
            'state'         => $state,
            'response_type' => 'code',
        ]);
    }

    public function handleCallback(array $params): array
    {
        $expected = Session::pull('instagram_dm_oauth_state');
        if (! $expected || ! isset($params['state']) || ! hash_equals($expected, (string) $params['state'])) {
            throw new RuntimeException('Invalid OAuth state. Please try connecting again.');
        }
        if (empty($params['code'])) {
            throw new RuntimeException('Missing authorization code from Instagram.');
        }

        if ($this->unified()) {
            return $this->handleUnifiedDmCallback((string) $params['code']);
        }

        $code = rtrim((string) $params['code'], '#_');

        $short = Http::asForm()->post(self::TOKEN_URL, [
            'client_id'     => $this->clientId(),
            'client_secret' => $this->clientSecret(),
            'grant_type'    => 'authorization_code',
            'redirect_uri'  => $this->callbackUrl(),
            'code'          => $code,
        ])->throw()->json();

        $shortToken = $short['access_token'] ?? null;
        $userId     = (string) ($short['user_id'] ?? '');
        if (! $shortToken || ! $userId) {
            throw new RuntimeException('Instagram did not return a valid access token.');
        }

        $long = Http::get(self::GRAPH_ROOT.'/access_token', [
            'grant_type'    => 'ig_exchange_token',
            'client_secret' => $this->clientSecret(),
            'access_token'  => $shortToken,
        ])->throw()->json();

        $longToken = $long['access_token'] ?? $shortToken;
        $expiresAt = isset($long['expires_in'])
            ? now()->addSeconds((int) $long['expires_in'])
            : now()->addDays(60);

        $user = Http::get(self::GRAPH_BASE.'/me', [
            'fields'       => 'id,username,name,account_type,profile_picture_url',
            'access_token' => $longToken,
        ])->throw()->json();

        $igId = (string) ($user['id'] ?? $userId);

        // Subscribe this account to messaging webhooks.
        $this->subscribe($igId, $longToken);

        // Instagram identifies the same account by more than one id: /me returns
        // the app-scoped user id, while webhook payloads carry the Instagram
        // account id. Record every alternate so inbound events resolve whichever
        // one Meta sends.
        $altIds = $this->discoverAltIds($igId, $longToken, $user['username'] ?? null);

        return [
            'name'                => $user['username'] ?? $user['name'] ?? $igId,
            'username'            => $user['username'] ?? $igId,
            'profile_picture'     => $user['profile_picture_url'] ?? null,
            'provider_identifier' => $igId,
            'access_token'        => $longToken,
            'token_expiration'    => $expiresAt->toDateTimeString(),
            'additional_settings' => [
                'account_type' => $user['account_type'] ?? null,
                'alt_ids'      => $altIds,
            ],
        ];
    }

    /**
     * Instagram, like Messenger, carries either text or one attachment per
     * message — so a captioned attachment is sent as attachment-then-text.
     */
    public function sendMessage(Integration $integration, Conversation $conversation, array $payload): array
    {
        $last = null;

        foreach ((array) ($payload['attachments'] ?? []) as $attachment) {
            if (empty($attachment['url'])) {
                continue;
            }

            $last = $this->deliver($integration, $conversation, ['attachment' => [
                'type'    => $attachment['kind'] ?? 'image',
                'payload' => ['url' => $attachment['url']],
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
        $resp = Http::post($this->sendUrl($integration), [
            'recipient'    => ['id' => $conversation->contact_id],
            'message'      => $message,
            'access_token' => $integration->access_token,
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
            Http::post($this->sendUrl($integration), [
                'recipient'     => ['id' => $conversation->contact_id],
                'sender_action' => $isTyping ? 'typing_on' : 'typing_off',
                'access_token'  => $integration->access_token,
            ]);
        } catch (\Throwable $e) {
            // Cosmetic only — never let it disrupt composing.
        }
    }

    public function fetchContactProfile(Integration $integration, string $contactId): array
    {
        $resp = Http::get($this->baseFor($integration)."/{$contactId}", [
            'fields'       => 'name,username,profile_pic',
            'access_token' => $integration->access_token,
        ]);

        if ($resp->failed()) {
            return ['name' => null, 'avatar' => null];
        }

        $data = $resp->json();

        return [
            'name'   => $data['username'] ?? $data['name'] ?? null,
            'avatar' => $data['profile_pic'] ?? null,
        ];
    }

    public function refreshToken(Integration $integration): Integration
    {
        if (! $integration->access_token) {
            return $integration;
        }

        if ($this->viaFacebook($integration)) {
            // Page tokens don't expire; only a user-token connection is re-extended.
            return $integration->token_expiration ? $this->refreshUnifiedToken($integration) : $integration;
        }

        $resp = Http::get(self::GRAPH_ROOT.'/refresh_access_token', [
            'grant_type'   => 'ig_refresh_token',
            'access_token' => $integration->access_token,
        ])->throw()->json();

        $integration->access_token     = $resp['access_token'] ?? $integration->access_token;
        $integration->token_expiration = isset($resp['expires_in'])
            ? now()->addSeconds((int) $resp['expires_in'])->toDateTimeString()
            : now()->addDays(60)->toDateTimeString();
        $integration->save();

        return $integration;
    }

    /** Messaging connection — never publishes organic posts. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException('Instagram DM is a messaging connection and does not publish posts.');
    }

    /**
     * Stop Meta delivering this account's DMs to our webhook.
     *
     * The token goes in the Authorization header: Graph ignores body params on
     * DELETE, so passing it as data silently unauthenticates the call.
     */
    public function disconnect(Integration $integration): void
    {
        if ($this->viaFacebook($integration) && $this->pageIdOf($integration) !== '') {
            $this->disconnectPage($integration);

            return;
        }

        if ($this->viaFacebook($integration)) {
            $this->disconnectAccount($integration);

            return;
        }

        try {
            $resp = Http::withToken($integration->access_token)
                ->delete(self::GRAPH_BASE.'/'.$integration->provider_identifier.'/subscribed_apps');

            if ($resp->failed()) {
                Log::warning('instagram_dm.unsubscribe_failed', [
                    'ig'    => $integration->provider_identifier,
                    'error' => data_get($resp->json(), 'error.message', 'HTTP '.$resp->status()),
                ]);
            }
        } catch (\Throwable $e) {
            Log::warning('instagram_dm.unsubscribe_failed', [
                'ig'    => $integration->provider_identifier,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Every other id Instagram uses for this same account. Read from the
     * conversations edge, where our own account appears as a participant under
     * its Instagram account id rather than the app-scoped id /me returns.
     *
     * @return array<int,string>
     */
    private function discoverAltIds(string $igId, string $token, ?string $username, ?string $base = null, array $extra = []): array
    {
        $ids = [];

        try {
            $resp = Http::get(($base ?? self::GRAPH_BASE)."/{$igId}/conversations", [
                'fields'       => 'participants',
                'access_token' => $token,
            ] + $extra);

            foreach (data_get($resp->json(), 'data', []) as $conversation) {
                foreach (data_get($conversation, 'participants.data', []) as $participant) {
                    // Our own account is the participant matching the logged-in username.
                    if ($username !== null && ($participant['username'] ?? null) === $username) {
                        $ids[(string) ($participant['id'] ?? '')] = true;
                    }
                }
            }
        } catch (\Throwable $e) {
            Log::info('instagram_dm.alt_id_lookup_failed', ['error' => $e->getMessage()]);
        }

        unset($ids[''], $ids[$igId]);

        return array_map('strval', array_keys($ids));
    }

    private function subscribe(string $igId, string $token): void
    {
        try {
            Http::post(self::GRAPH_BASE."/{$igId}/subscribed_apps", [
                'subscribed_fields' => 'messages',
                'access_token'      => $token,
            ])->throw();
        } catch (\Throwable $e) {
            Log::warning('instagram_dm.subscribe_failed', ['ig' => $igId, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Unified login: one DM card per shared account, each subscribed through
     * its linked Facebook Page (Instagram messaging under Facebook Login runs
     * on the Page). An account without a Page can't receive DMs here.
     *
     * @return array<string,mixed>
     */
    private function handleUnifiedDmCallback(string $code): array
    {
        $data = $this->handleUnifiedCallback($code);

        // System-user token: messaging runs on the Instagram account itself, no
        // Page needed. The controller lets the user pick which accounts get a
        // card, then afterCardSaved() subscribes each one to the webhook.
        if (! empty($data['_system_user'])) {
            return $data;
        }

        $rows = [];

        foreach ($data['_accounts'] as $row) {
            $pageId = $row['additional_settings']['page_id'] ?? null;

            if (! $pageId) {
                Log::warning('instagram_dm.no_linked_page', ['ig' => $row['provider_identifier']]);

                continue;
            }

            $this->subscribePage((string) $pageId, (string) $row['access_token']);
            $row['additional_settings']['alt_ids'] = $this->discoverAltIds(
                (string) $row['provider_identifier'],
                (string) $row['access_token'],
                $row['username'] ?? null,
                $this->unifiedGraphBase(),
                ['platform' => 'instagram'],
            );
            $rows[] = $row;
        }

        if ($rows === []) {
            throw new RuntimeException(
                'Instagram DMs need the Instagram account to be linked to a Facebook Page you manage. '
                .'Link it in Instagram (Settings → Account type and tools → Connect a Facebook Page), then connect again and select that Page.'
            );
        }

        return $rows[0] + ['_accounts' => $rows];
    }

    private function viaFacebook(Integration $integration): bool
    {
        return data_get($integration->additional_settings, 'login') === 'facebook';
    }

    private function baseFor(Integration $integration): string
    {
        return $this->viaFacebook($integration) ? $this->unifiedGraphBase() : self::GRAPH_BASE;
    }

    /**
     * Older Unified cards send through the linked Page; system-user cards (no
     * page_id) send as the Instagram account itself.
     */
    private function sendUrl(Integration $integration): string
    {
        if ($this->viaFacebook($integration)) {
            $pageId = $this->pageIdOf($integration);

            return $this->unifiedGraphBase().'/'.($pageId !== '' ? $pageId : $integration->provider_identifier).'/messages';
        }

        return self::GRAPH_BASE.'/'.$integration->provider_identifier.'/messages';
    }

    private function subscribePage(string $pageId, string $pageToken): void
    {
        try {
            Http::post($this->unifiedGraphBase()."/{$pageId}/subscribed_apps", [
                'subscribed_fields' => 'messages',
                'access_token'      => $pageToken,
            ])->throw();
        } catch (\Throwable $e) {
            Log::warning('instagram_dm.page_subscribe_failed', ['page' => $pageId, 'error' => $e->getMessage()]);
        }
    }

    /**
     * The Page subscription is shared with Messenger (same app), so it's only
     * removed when no other live Messenger or Instagram DM card uses the Page.
     */
    private function disconnectPage(Integration $integration): void
    {
        $pageId = (string) data_get($integration->additional_settings, 'page_id', '');
        if ($pageId === '') {
            return;
        }

        $stillUsed = Integration::query()
            ->where('id', '!=', $integration->id)
            ->where(function ($q) use ($pageId) {
                $q->where(fn ($m) => $m->where('identifier', 'messenger')->where('provider_identifier', $pageId))
                    ->orWhere(fn ($d) => $d->where('identifier', 'instagram_dm')->where('additional_settings->page_id', $pageId));
            })
            ->exists();

        if ($stillUsed) {
            return;
        }

        try {
            $resp = Http::withToken($integration->access_token)
                ->delete($this->unifiedGraphBase()."/{$pageId}/subscribed_apps");

            if ($resp->failed()) {
                Log::warning('instagram_dm.unsubscribe_failed', ['page' => $pageId, 'error' => data_get($resp->json(), 'error.message', 'HTTP '.$resp->status())]);
            }
        } catch (\Throwable $e) {
            Log::warning('instagram_dm.unsubscribe_failed', ['page' => $pageId, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Called by IntegrationController after a card is created or refreshed.
     * Unified cards get their webhook subscription (system-user cards without
     * a Page subscribe the Instagram account itself) and their other ids, so
     * inbound DMs are routed to this card.
     */
    public function afterCardSaved(Integration $integration): void
    {
        if (! $this->viaFacebook($integration)) {
            return;
        }

        $igId   = (string) $integration->provider_identifier;
        $token  = (string) $integration->access_token;
        $pageId = $this->pageIdOf($integration);

        // Both calls are idempotent, so re-running after the Page path is harmless.
        $pageId !== '' ? $this->subscribePage($pageId, $token) : $this->subscribeAccount($igId, $token);

        $altIds = $this->discoverAltIds($igId, $token, $integration->username, $this->unifiedGraphBase(), ['platform' => 'instagram']);

        $settings = (array) ($integration->additional_settings ?? []);
        $settings['alt_ids'] = array_values(array_unique(array_merge((array) ($settings['alt_ids'] ?? []), $altIds)));
        $settings['dm_subscribed_at'] = now()->toIso8601String();
        $integration->additional_settings = $settings;
        $integration->save();
    }

    private const DM_FIELDS = 'messages,messaging_postbacks,messaging_seen,message_reactions,messaging_referral';

    private function subscribeAccount(string $igId, string $token): void
    {
        try {
            $resp = Http::asForm()->post($this->unifiedGraphBase()."/{$igId}/subscribed_apps", [
                'subscribed_fields' => self::DM_FIELDS,
                'access_token'      => $token,
            ]);

            // A field the app isn't set up for rejects the whole call: fall back to messages only.
            if ($resp->failed()) {
                Log::warning('instagram_dm.account_subscribe_retry', ['ig' => $igId, 'error' => data_get($resp->json(), 'error.message', 'HTTP '.$resp->status())]);

                $resp = Http::asForm()->post($this->unifiedGraphBase()."/{$igId}/subscribed_apps", [
                    'subscribed_fields' => 'messages',
                    'access_token'      => $token,
                ]);
            }

            if ($resp->failed()) {
                Log::warning('instagram_dm.account_subscribe_failed', ['ig' => $igId, 'error' => data_get($resp->json(), 'error.message', 'HTTP '.$resp->status())]);
            }
        } catch (\Throwable $e) {
            Log::warning('instagram_dm.account_subscribe_failed', ['ig' => $igId, 'error' => $e->getMessage()]);
        }
    }

    /** Unsubscribe a system-user card's account unless another live DM card still uses it. */
    private function disconnectAccount(Integration $integration): void
    {
        $igId = (string) $integration->provider_identifier;

        $stillUsed = Integration::query()
            ->where('id', '!=', $integration->id)
            ->where('identifier', 'instagram_dm')
            ->where('provider_identifier', $igId)
            ->exists();

        if ($stillUsed) {
            return;
        }

        try {
            $resp = Http::withToken((string) $integration->access_token)
                ->delete($this->unifiedGraphBase()."/{$igId}/subscribed_apps");

            if ($resp->failed()) {
                Log::warning('instagram_dm.unsubscribe_failed', ['ig' => $igId, 'error' => data_get($resp->json(), 'error.message', 'HTTP '.$resp->status())]);
            }
        } catch (\Throwable $e) {
            Log::warning('instagram_dm.unsubscribe_failed', ['ig' => $igId, 'error' => $e->getMessage()]);
        }
    }

    private function pageIdOf(Integration $integration): string
    {
        return (string) data_get($integration->additional_settings, 'page_id', '');
    }

    protected function unifiedDialogExtras(): array
    {
        return config('services.instagram_dm.prompt_login') ? ['prompt' => 'login'] : [];
    }

    /** DM's own configuration (messaging permissions only), else the shared one. */
    protected function unifiedConfigId(): ?string
    {
        $id = config('services.instagram_dm.config_id') ?: config('services.instagram.config_id');

        return filled($id) ? (string) $id : null;
    }

    protected function unifiedScopes(): string
    {
        return 'instagram_basic,instagram_manage_messages,pages_show_list,pages_read_engagement,pages_manage_metadata,business_management';
    }
    /**
     * Instagram Login authenticates against the Instagram app id, not the
     * Facebook one — mismatching them fails with "Invalid platform app".
     */
    private function clientId(): string
    {
        return (string) (
            config('services.instagram_dm.client_id')
            ?: config('services.instagram.client_id')
            ?: config('services.facebook.client_id')
            ?: ''
        );
    }

    private function clientSecret(): string
    {
        return (string) (
            config('services.instagram_dm.client_secret')
            ?: config('services.instagram.client_secret')
            ?: config('services.facebook.client_secret')
            ?: ''
        );
    }
}
