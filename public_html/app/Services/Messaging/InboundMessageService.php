<?php

namespace App\Services\Messaging;

use App\Events\MessageReceived;
use App\Integrations\Contracts\MessagingProvider;
use App\Integrations\IntegrationManager;
use App\Models\Conversation;
use App\Models\Integration;
use App\Models\Message;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Parses Meta messaging webhook batches for all three channels and turns them
 * into conversations + messages. WhatsApp uses `object: whatsapp_business_account`
 * with entry[].changes[].value; Messenger (`page`) and Instagram (`instagram`)
 * share the entry[].messaging[] shape.
 */
class InboundMessageService
{
    public function __construct(private readonly IntegrationManager $manager) {}

    /** @param array<string,mixed> $payload */
    public function process(array $payload): void
    {
        match ($payload['object'] ?? null) {
            'whatsapp_business_account' => $this->handleWhatsApp($payload),
            'page'                      => $this->handleMessagingEvents($payload, 'messenger', 'messenger'),
            'instagram'                 => $this->handleMessagingEvents($payload, 'instagram_dm', 'instagram'),
            default                     => null,
        };
    }

    // ---------------------------------------------------------------- WhatsApp

    /** @param array<string,mixed> $payload */
    private function handleWhatsApp(array $payload): void
    {
        foreach ($payload['entry'] ?? [] as $entry) {
            foreach ($entry['changes'] ?? [] as $change) {
                if (($change['field'] ?? '') !== 'messages') {
                    continue;
                }

                $value         = $change['value'] ?? [];
                $phoneNumberId = data_get($value, 'metadata.phone_number_id');
                $integration   = $this->resolve('whatsapp', $phoneNumberId);

                if (! $integration) {
                    continue;
                }

                // The customer's WhatsApp profile name ships in the webhook.
                $names = collect($value['contacts'] ?? [])
                    ->mapWithKeys(fn ($c) => [(string) ($c['wa_id'] ?? '') => data_get($c, 'profile.name')]);

                foreach ($value['messages'] ?? [] as $msg) {
                    $from         = (string) ($msg['from'] ?? '');
                    $conversation = $this->upsertConversation(
                        $integration,
                        $from,
                        $names[$from] ?? null,
                        null,
                        ['phone_number_id' => $phoneNumberId],
                    );

                    [$type, $body, $attachments] = $this->whatsAppContent($msg);
                    $this->storeInbound($conversation, $msg['id'] ?? null, $type, $body, $attachments, $msg['timestamp'] ?? null);
                }

                // Delivery/read receipts for our outbound messages.
                foreach ($value['statuses'] ?? [] as $status) {
                    $this->applyStatus($status['id'] ?? null, $status['status'] ?? null);
                }
            }
        }
    }

    /**
     * @param  array<string,mixed>  $msg
     * @return array{0:string,1:?string,2:?array}
     */
    private function whatsAppContent(array $msg): array
    {
        $type = $msg['type'] ?? 'text';

        // `kind` drives how the inbox renders it; the bytes are fetched later via
        // the media proxy using `id` (WhatsApp never sends a usable url).
        $media = fn (string $node, string $kind): array => [[
            'id'   => data_get($msg, "{$node}.id"),
            'mime' => data_get($msg, "{$node}.mime_type"),
            'kind' => $kind,
        ]];

        return match ($type) {
            'text'     => ['text', data_get($msg, 'text.body'), null],
            'image'    => ['image', data_get($msg, 'image.caption'), $media('image', 'image')],
            'video'    => ['video', data_get($msg, 'video.caption'), $media('video', 'video')],
            'audio'    => ['audio', null, $media('audio', 'audio')],
            'voice'    => ['audio', null, $media('voice', 'audio')],
            'document' => ['file', data_get($msg, 'document.filename'), $media('document', 'file')],
            'sticker'  => ['image', null, $media('sticker', 'image')],
            default    => [(string) $type, data_get($msg, 'text.body') ?? ucfirst((string) $type), null],
        };
    }

    // ------------------------------------------------- Messenger / Instagram

    /**
     * Shared handler for the entry[].messaging[] shape used by both Messenger
     * (Pages) and Instagram DMs.
     *
     * @param array<string,mixed> $payload
     */
    private function handleMessagingEvents(array $payload, string $identifier, string $channel): void
    {
        foreach ($payload['entry'] ?? [] as $entry) {
            $accountId   = (string) ($entry['id'] ?? '');
            $integration = $this->resolve($identifier, $accountId);

            if (! $integration) {
                continue;
            }

            foreach ($entry['messaging'] ?? [] as $event) {
                // Echoes are copies of messages we sent — ignore (we already stored them).
                if (data_get($event, 'message.is_echo')) {
                    continue;
                }

                if (isset($event['delivery']) || isset($event['read'])) {
                    // Delivery/read receipts carry mids; best-effort status bump.
                    foreach ((array) data_get($event, 'delivery.mids', []) as $mid) {
                        $this->applyStatus($mid, 'delivered');
                    }
                    continue;
                }

                if (! isset($event['message'])) {
                    continue;
                }

                $senderId  = (string) data_get($event, 'sender.id');
                $contactId = $senderId === $accountId
                    ? (string) data_get($event, 'recipient.id')
                    : $senderId;

                $conversation = $this->upsertConversation($integration, $contactId, null, null, []);
                [$type, $body, $attachments] = $this->metaContent($event['message']);
                $this->storeInbound($conversation, data_get($event, 'message.mid'), $type, $body, $attachments, $event['timestamp'] ?? null);
            }
        }
    }

    /**
     * @param  array<string,mixed>  $message
     * @return array{0:string,1:?string,2:?array}
     */
    private function metaContent(array $message): array
    {
        $attachments = [];
        $type        = 'text';

        foreach ($message['attachments'] ?? [] as $att) {
            // Stickers/GIFs are images as far as rendering is concerned.
            $attType = $att['type'] ?? 'file';
            $kind    = in_array($attType, ['sticker', 'gif'], true) ? 'image' : $attType;
            $type    = in_array($kind, ['image', 'video', 'audio'], true) ? $kind : 'file';

            $attachments[] = ['url' => data_get($att, 'payload.url'), 'kind' => $kind];
        }

        return [
            $attachments === [] ? 'text' : $type,
            $message['text'] ?? null,
            $attachments === [] ? null : $attachments,
        ];
    }

    // ------------------------------------------------------------- persistence

    /**
     * Find the connection an event belongs to.
     *
     * Instagram exposes two different ids for the same account — the app-scoped
     * user id returned by /me (stored as provider_identifier) and the Instagram
     * account id used in webhook payloads — so also match the alternates we
     * recorded at connect time. An unmatched event is logged: silently dropping
     * it looks identical to "the platform never delivered anything".
     */
    private function resolve(string $identifier, ?string $providerId): ?Integration
    {
        if (! $providerId) {
            return null;
        }

        $providerId = (string) $providerId;

        $integration = Integration::where('identifier', $identifier)
            ->where('provider_identifier', $providerId)
            ->where('disabled', false)
            ->first();

        if (! $integration) {
            $integration = Integration::where('identifier', $identifier)
                ->where('disabled', false)
                ->get()
                ->first(fn (Integration $i) => in_array(
                    $providerId,
                    array_map('strval', (array) data_get($i->additional_settings, 'alt_ids', [])),
                    true,
                ));
        }

        if (! $integration) {
            Log::warning('meta.webhook.unmatched_account', [
                'identifier' => $identifier,
                'account_id' => $providerId,
            ]);
        }

        return $integration;
    }

    /**
     * @param array<string,mixed> $meta
     */
    private function upsertConversation(
        Integration $integration,
        string $contactId,
        ?string $name,
        ?string $avatar,
        array $meta,
    ): Conversation {
        $conversation = Conversation::firstOrNew([
            'integration_id' => $integration->id,
            'contact_id'     => $contactId,
        ]);

        if (! $conversation->exists) {
            $conversation->organization_id = $integration->organization_id;
            $conversation->channel         = $this->channelFor($integration->identifier);
            $conversation->meta            = $meta;

            // Messenger/Instagram webhooks only give an opaque id — fetch the
            // real name/avatar from the platform on first contact.
            if (! $name) {
                [$name, $avatar] = $this->fetchProfile($integration, $contactId);
            }
        } elseif (! $avatar && $this->avatarExpired($conversation->contact_avatar)) {
            // Meta photo links expire after a few days: refresh on the next message.
            [, $fresh] = $this->fetchProfile($integration, $contactId);
            $conversation->contact_avatar = $fresh;
        }

        if ($name && ! $conversation->contact_name) {
            $conversation->contact_name = $name;
        }
        if ($avatar && ! $conversation->contact_avatar) {
            $conversation->contact_avatar = $avatar;
        }

        $conversation->save();

        return $conversation;
    }

    /**
     * Meta CDN links (fbcdn / cdninstagram) carry their expiry as a hex unix
     * time in the `oe` query parameter.
     */
    private function avatarExpired(?string $url): bool
    {
        if (! $url) {
            return false;
        }

        parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
        $oe = $query['oe'] ?? null;

        return is_string($oe) && ctype_xdigit($oe) && hexdec($oe) < time() + 3600;
    }

    /**
     * @return array{0:?string,1:?string}
     */
    private function fetchProfile(Integration $integration, string $contactId): array
    {
        try {
            $provider = $this->manager->get($integration->identifier);
            if ($provider instanceof MessagingProvider) {
                $profile = $provider->fetchContactProfile($integration, $contactId);

                return [$profile['name'] ?? null, $profile['avatar'] ?? null];
            }
        } catch (\Throwable $e) {
            Log::info('meta.webhook.profile_fetch_failed', ['error' => $e->getMessage()]);
        }

        return [null, null];
    }

    private function storeInbound(
        Conversation $conversation,
        ?string $providerMessageId,
        string $type,
        ?string $body,
        ?array $attachments,
        int|string|null $timestamp,
    ): void {
        // Idempotency — Meta retries webhooks, so the same message can arrive twice.
        if ($providerMessageId && Message::where('provider_message_id', $providerMessageId)->exists()) {
            return;
        }

        $sentAt = $this->toCarbon($timestamp);

        $message = Message::create([
            'conversation_id'     => $conversation->id,
            'organization_id'     => $conversation->organization_id,
            'direction'           => 'in',
            'provider_message_id' => $providerMessageId,
            'type'                => $type,
            'body'                => $body,
            'attachments'         => $attachments,
            'status'              => 'received',
            'sent_at'             => $sentAt,
        ]);

        $conversation->forceFill([
            'last_message_at'      => $sentAt,
            'last_message_preview' => Str::limit((string) ($body ?? ucfirst($type)), 200),
            'unread_count'         => $conversation->unread_count + 1,
            // Any inbound message (re)opens the platform's 24h free-reply window.
            'window_expires_at'    => now()->addHours(24),
        ])->save();

        broadcast(new MessageReceived($message, $conversation));
    }

    private function applyStatus(?string $providerMessageId, ?string $status): void
    {
        if (! $providerMessageId || ! $status) {
            return;
        }

        // Only advance the lifecycle forward (received/sent -> delivered -> read).
        Message::where('provider_message_id', $providerMessageId)
            ->where('direction', 'out')
            ->update(['status' => $status]);
    }

    private function channelFor(string $identifier): string
    {
        return match ($identifier) {
            'whatsapp'     => 'whatsapp',
            'messenger'    => 'messenger',
            'instagram_dm' => 'instagram',
            default        => $identifier,
        };
    }

    /** WhatsApp sends unix seconds; Messenger/Instagram send milliseconds. */
    private function toCarbon(int|string|null $timestamp): Carbon
    {
        if ($timestamp === null || $timestamp === '') {
            return now();
        }

        $ts = (int) $timestamp;

        return $ts > 100000000000
            ? Carbon::createFromTimestampMs($ts)
            : Carbon::createFromTimestamp($ts);
    }
}
