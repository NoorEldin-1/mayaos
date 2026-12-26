<?php

namespace App\Integrations\Contracts;

use App\Models\Conversation;
use App\Models\Integration;

/**
 * Implemented by the standalone messaging connections (WhatsApp, Messenger,
 * Instagram DMs) so the inbox can send replies and resolve real contact names
 * regardless of channel.
 */
interface MessagingProvider
{
    /**
     * Send an outbound message to the conversation's contact.
     *
     * @param  array{type?:string,body?:?string,attachments?:array}  $payload
     * @return array{provider_message_id:?string,status:string,error:?string}
     */
    public function sendMessage(Integration $integration, Conversation $conversation, array $payload): array;

    /**
     * Show/hide a "typing…" indicator to the customer while an agent composes.
     *
     * Note this is one-directional: Meta lets a business signal typing to the
     * customer, but never notifies us when the customer is typing.
     * Implementations must not throw — it is a cosmetic side channel.
     */
    public function sendTypingIndicator(Integration $integration, Conversation $conversation, bool $isTyping): void;

    /**
     * Tear down the platform-side connection: unsubscribe the account from our
     * webhook so the platform stops delivering events after disconnect.
     * Implementations must not throw — disconnect has to succeed locally even
     * when the remote call fails (expired token, revoked app, etc.).
     */
    public function disconnect(Integration $integration): void;

    /**
     * Resolve a contact's real display name + avatar from the platform. Called
     * once when a conversation is first created (webhooks only carry an opaque
     * id for Messenger/Instagram). Returns nulls when the platform withholds it.
     *
     * @return array{name:?string,avatar:?string}
     */
    public function fetchContactProfile(Integration $integration, string $contactId): array;
}
