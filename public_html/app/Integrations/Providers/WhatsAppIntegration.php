<?php

namespace App\Integrations\Providers;

use App\Integrations\AbstractIntegration;
use App\Integrations\Contracts\MessagingProvider;
use App\Models\Conversation;
use App\Models\Integration;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * WhatsApp Cloud API inbox connection via Meta-hosted Embedded Signup (option B).
 *
 * The "Connect WhatsApp" button sends the customer to Meta's hosted onboarding
 * page (built from the Embedded Signup config_id). They pick/create their WABA
 * and phone number there, and Meta redirects back to our callback with a code.
 * We exchange it for a business token, discover the WABA + phone number, and
 * subscribe the WABA to our webhook.
 */
class WhatsAppIntegration extends AbstractIntegration implements MessagingProvider
{
    public function identifier(): string
    {
        return 'whatsapp';
    }

    public function name(): string
    {
        return 'WhatsApp';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/whatsapp';
    }

    /**
     * Meta-hosted Embedded Signup landing page. The customer completes onboarding
     * on Meta's side and is redirected back to our callback with an OAuth code.
     */
    public function redirectUrl(): string
    {
        $extras = json_encode([
            'version'            => 'v4',
            'sessionInfoVersion' => '3',
            'featureType'        => 'whatsapp_business_app_onboarding',
        ]);

        return 'https://business.facebook.com/messaging/whatsapp/onboard/?'.http_build_query([
            'app_id'       => config('services.whatsapp.client_id'),
            'config_id'    => config('services.whatsapp.config_id'),
            'redirect_uri' => $this->callbackUrl(),
            'extras'       => $extras,
        ]);
    }

    public function handleCallback(array $params): array
    {
        if (empty($params['code'])) {
            throw new RuntimeException('Missing authorization code from WhatsApp onboarding.');
        }

        // Exchange the code for a long-lived business token.
        $token = Http::get($this->graphUrl('/oauth/access_token'), [
            'client_id'     => config('services.whatsapp.client_id'),
            'client_secret' => config('services.whatsapp.client_secret'),
            'redirect_uri'  => $this->callbackUrl(),
            'code'          => $params['code'],
        ])->throw()->json()['access_token'] ?? null;

        if (! $token) {
            throw new RuntimeException('WhatsApp did not return an access token.');
        }

        // Discover the WhatsApp Business Account the customer granted.
        $wabaId = $this->grantedWabaId($token);
        if (! $wabaId) {
            throw new RuntimeException('Could not resolve the WhatsApp Business Account. Please retry the connection.');
        }

        // Resolve the phone number registered under it.
        $phone = Http::get($this->graphUrl("/{$wabaId}/phone_numbers"), [
            'fields'       => 'id,display_phone_number,verified_name',
            'access_token' => $token,
        ])->throw()->json();

        $number        = $phone['data'][0] ?? null;
        $phoneNumberId = $number['id'] ?? null;
        if (! $phoneNumberId) {
            throw new RuntimeException('No phone number found on the connected WhatsApp Business Account.');
        }

        // Subscribe our app to this WABA's webhooks + register the number for Cloud API.
        $this->subscribeWaba($wabaId, $token);
        $this->registerNumber($phoneNumberId, $token);

        return [
            'name'                => $number['verified_name'] ?? ($number['display_phone_number'] ?? 'WhatsApp'),
            'username'            => $number['display_phone_number'] ?? $phoneNumberId,
            'profile_picture'     => null,
            // Webhook routes WhatsApp events by metadata.phone_number_id.
            'provider_identifier' => (string) $phoneNumberId,
            'access_token'        => $token,
            'token_expiration'    => null, // business/system-user token — long-lived.
            'additional_settings' => [
                'waba_id'              => $wabaId,
                'display_phone_number' => $number['display_phone_number'] ?? null,
                'verified_name'        => $number['verified_name'] ?? null,
            ],
        ];
    }

    /**
     * Unlike Messenger/Instagram, WhatsApp carries a caption on the media object
     * itself — so an image with text is a single message rather than two. Audio
     * and stickers accept no caption, so any text there follows separately.
     */
    /**
     * Complete a SELF-HOSTED Embedded Signup: the popup on our Integrations page
     * hands the frontend an OAuth code plus (via the WA_EMBEDDED_SIGNUP message
     * event) the waba_id/phone_number_id, and the frontend posts them here.
     *
     * This path exists because the Meta-hosted onboarding link finishes on
     * Meta's side without ever redirecting back to redirect_uri (observed live
     * 2026-07-30), so the code/asset ids must be captured client-side instead.
     *
     * Note: Embedded Signup codes are exchanged WITHOUT a redirect_uri.
     *
     * @return array<string,mixed>  Integration fillable payload
     */
    public function finalizeEmbeddedSignup(string $code, ?string $wabaId, ?string $phoneNumberId): array
    {
        $token = Http::get($this->graphUrl('/oauth/access_token'), [
            'client_id'     => config('services.whatsapp.client_id'),
            'client_secret' => config('services.whatsapp.client_secret'),
            'code'          => $code,
        ])->throw()->json()['access_token'] ?? null;

        if (! $token) {
            throw new RuntimeException('WhatsApp did not return an access token for the signup code.');
        }

        // The message event normally supplies the ids; fall back to resolving
        // the WABA from the token's granular scopes if it was missed.
        $wabaId = $wabaId ?: $this->grantedWabaId($token);
        if (! $wabaId) {
            throw new RuntimeException('Could not resolve the WhatsApp Business Account. Please retry the connection.');
        }

        if ($phoneNumberId) {
            $number = Http::withToken($token)
                ->get($this->graphUrl("/{$phoneNumberId}"), [
                    'fields' => 'id,display_phone_number,verified_name',
                ])->throw()->json();
        } else {
            $number = Http::withToken($token)
                ->get($this->graphUrl("/{$wabaId}/phone_numbers"), [
                    'fields' => 'id,display_phone_number,verified_name',
                ])->throw()->json()['data'][0] ?? null;
        }

        $phoneNumberId = $number['id'] ?? null;
        if (! $phoneNumberId) {
            throw new RuntimeException('No phone number found on the connected WhatsApp Business Account.');
        }

        $this->subscribeWaba($wabaId, $token);
        $this->registerNumber($phoneNumberId, $token);

        return [
            'name'                => $number['verified_name'] ?? ($number['display_phone_number'] ?? 'WhatsApp'),
            'username'            => $number['display_phone_number'] ?? $phoneNumberId,
            'profile_picture'     => null,
            'provider_identifier' => (string) $phoneNumberId,
            'access_token'        => $token,
            'token_expiration'    => null,
            'additional_settings' => [
                'waba_id'              => $wabaId,
                'display_phone_number' => $number['display_phone_number'] ?? null,
                'verified_name'        => $number['verified_name'] ?? null,
            ],
        ];
    }

    public function sendMessage(Integration $integration, Conversation $conversation, array $payload): array
    {
        $text        = trim((string) ($payload['body'] ?? ''));
        $attachments = array_values(array_filter(
            (array) ($payload['attachments'] ?? []),
            fn ($a) => ! empty($a['url']),
        ));

        if ($attachments === [] && $text === '') {
            return ['provider_message_id' => null, 'status' => 'failed', 'error' => 'Nothing to send.'];
        }

        $last          = null;
        $captionUsedBy = null;

        foreach ($attachments as $index => $attachment) {
            $type = $this->mediaType($attachment['kind'] ?? 'file');
            $node = ['link' => $attachment['url']];

            // Caption rides along with the first attachment that supports one.
            if ($text !== '' && $captionUsedBy === null && in_array($type, ['image', 'video', 'document'], true)) {
                $node['caption'] = $text;
                $captionUsedBy   = $index;
            }

            $last = $this->deliver($integration, $conversation, ['type' => $type, $type => $node]);

            if ($last['status'] === 'failed') {
                return $last;
            }
        }

        if ($text !== '' && $captionUsedBy === null) {
            $last = $this->deliver($integration, $conversation, [
                'type' => 'text',
                'text' => ['body' => $text],
            ]);
        }

        return $last ?? ['provider_message_id' => null, 'status' => 'failed', 'error' => 'Nothing to send.'];
    }

    /** Map our internal attachment kind onto the Cloud API media object name. */
    private function mediaType(string $kind): string
    {
        return match ($kind) {
            'image'   => 'image',
            'video'   => 'video',
            'audio'   => 'audio',
            'sticker' => 'sticker',
            default   => 'document',
        };
    }

    /** @param array<string,mixed> $message */
    private function deliver(Integration $integration, Conversation $conversation, array $message): array
    {
        $resp = Http::withToken($integration->access_token)->post(
            $this->graphUrl('/'.$integration->provider_identifier.'/messages'),
            array_merge([
                'messaging_product' => 'whatsapp',
                'recipient_type'    => 'individual',
                'to'                => $conversation->contact_id,
            ], $message),
        );

        if ($resp->failed()) {
            return [
                'provider_message_id' => null,
                'status'              => 'failed',
                'error'               => data_get($resp->json(), 'error.message', 'Send failed.'),
            ];
        }

        return [
            'provider_message_id' => data_get($resp->json(), 'messages.0.id'),
            'status'              => 'sent',
            'error'               => null,
        ];
    }

    /**
     * Message templates on the connected WABA. Templates are the only way to
     * message a customer outside the 24h service window, and creating one is
     * the canonical whatsapp_business_management operation.
     *
     * @return array<int,array<string,mixed>>
     */
    public function listTemplates(Integration $integration): array
    {
        $wabaId = data_get($integration->additional_settings, 'waba_id');
        if (! $wabaId) {
            return [];
        }

        $resp = Http::withToken($integration->access_token)
            ->get($this->graphUrl("/{$wabaId}/message_templates"), [
                'fields' => 'name,status,category,language,components',
                'limit'  => 100,
            ]);

        if ($resp->failed()) {
            throw new RuntimeException(
                data_get($resp->json(), 'error.message', 'Could not load templates.')
            );
        }

        return data_get($resp->json(), 'data', []);
    }

    /**
     * Create a message template (goes to Meta review, returned status PENDING).
     *
     * @param  array{name:string,language:string,category:string,body:string}  $data
     * @return array<string,mixed>
     */
    public function createTemplate(Integration $integration, array $data): array
    {
        $wabaId = data_get($integration->additional_settings, 'waba_id');
        if (! $wabaId) {
            throw new RuntimeException('This WhatsApp connection has no Business Account id.');
        }

        $body = ['type' => 'BODY', 'text' => $data['body']];

        // Meta requires sample values for every {{n}} variable in the body.
        if (preg_match_all('/\{\{(\d+)\}\}/', $data['body'], $m)) {
            $count = count(array_unique($m[1]));
            $body['example'] = [
                'body_text' => [array_map(fn ($i) => "Sample {$i}", range(1, $count))],
            ];
        }

        $resp = Http::withToken($integration->access_token)
            ->post($this->graphUrl("/{$wabaId}/message_templates"), [
                'name'       => $data['name'],
                'language'   => $data['language'],
                'category'   => $data['category'],
                'components' => [$body],
            ]);

        if ($resp->failed()) {
            throw new RuntimeException(
                data_get($resp->json(), 'error.error_user_msg')
                    ?? data_get($resp->json(), 'error.message', 'Template creation failed.')
            );
        }

        return $resp->json();
    }

    /**
     * The Cloud API only allows a typing indicator as a direct reply to a
     * specific inbound message id, which does not map to "an agent is composing".
     * No-op rather than firing misleading calls.
     */
    public function sendTypingIndicator(Integration $integration, Conversation $conversation, bool $isTyping): void
    {
        // Intentionally empty.
    }

    /**
     * WhatsApp has no contact-profile lookup API — the customer's profile name
     * arrives in the inbound webhook and is stored then. Nothing to fetch here.
     */
    public function fetchContactProfile(Integration $integration, string $contactId): array
    {
        return ['name' => null, 'avatar' => null];
    }

    /** Messaging connection — never publishes organic posts. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException('WhatsApp is a messaging connection and does not publish posts.');
    }

    /** Stop Meta delivering this WABA's messages to our webhook. */
    public function disconnect(Integration $integration): void
    {
        $wabaId = data_get($integration->additional_settings, 'waba_id');

        if (! $wabaId) {
            return;
        }

        try {
            $resp = Http::withToken($integration->access_token)
                ->delete($this->graphUrl("/{$wabaId}/subscribed_apps"));

            if ($resp->failed()) {
                Log::warning('whatsapp.unsubscribe_failed', [
                    'waba'  => $wabaId,
                    'error' => data_get($resp->json(), 'error.message', 'HTTP '.$resp->status()),
                ]);
            }
        } catch (\Throwable $e) {
            Log::warning('whatsapp.unsubscribe_failed', ['waba' => $wabaId, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Resolve the granted WABA id from the token's granular_scopes
     * (whatsapp_business_management) via the debug_token endpoint.
     */
    private function grantedWabaId(string $token): ?string
    {
        $appId     = config('services.whatsapp.client_id');
        $appSecret = config('services.whatsapp.client_secret');

        $debug = Http::get($this->graphUrl('/debug_token'), [
            'input_token'  => $token,
            'access_token' => $appId.'|'.$appSecret,
        ])->json();

        foreach (data_get($debug, 'data.granular_scopes', []) as $scope) {
            if (($scope['scope'] ?? '') === 'whatsapp_business_management') {
                $target = data_get($scope, 'target_ids.0');
                if ($target) {
                    return (string) $target;
                }
            }
        }

        return null;
    }

    private function subscribeWaba(string $wabaId, string $token): void
    {
        try {
            Http::withToken($token)->post($this->graphUrl("/{$wabaId}/subscribed_apps"))->throw();
        } catch (\Throwable $e) {
            Log::warning('whatsapp.subscribe_failed', ['waba' => $wabaId, 'error' => $e->getMessage()]);
        }
    }

    private function registerNumber(string $phoneNumberId, string $token): void
    {
        try {
            Http::withToken($token)->post($this->graphUrl("/{$phoneNumberId}/register"), [
                'messaging_product' => 'whatsapp',
                'pin'               => str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT),
            ]);
            // Non-fatal on failure: the number may already be registered.
        } catch (\Throwable $e) {
            Log::info('whatsapp.register_skipped', ['phone' => $phoneNumberId, 'error' => $e->getMessage()]);
        }
    }

    private function graphUrl(string $path = ''): string
    {
        return 'https://graph.facebook.com/'.$this->graphVersion().$path;
    }

    private function graphVersion(): string
    {
        $version = (string) config('services.whatsapp.graph_version', 'v22.0');

        return str_starts_with($version, 'v') ? $version : 'v'.$version;
    }
}
