<?php

namespace App\Events;

use App\Models\Conversation;
use App\Models\Message;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcast;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

/**
 * A new message (inbound or outbound) landed in a conversation. Broadcast to the
 * whole organization so every open inbox tab updates live over Reverb.
 */
class MessageReceived implements ShouldBroadcast
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public Message $message,
        public Conversation $conversation,
    ) {}

    /** @return array<int, \Illuminate\Broadcasting\Channel> */
    public function broadcastOn(): array
    {
        return [
            new PrivateChannel('org.'.$this->conversation->organization_id.'.messaging'),
        ];
    }

    public function broadcastAs(): string
    {
        return 'MessageReceived';
    }

    public function broadcastWith(): array
    {
        return [
            'message' => [
                'id'                  => $this->message->id,
                'conversation_id'     => $this->message->conversation_id,
                'direction'           => $this->message->direction,
                'type'                => $this->message->type,
                'body'                => $this->message->body,
                'attachments'         => $this->message->attachments,
                'status'              => $this->message->status,
                'provider_message_id' => $this->message->provider_message_id,
                'created_at'          => $this->message->created_at?->toIso8601String(),
            ],
            'conversation' => [
                'id'                   => $this->conversation->id,
                'integration_id'       => $this->conversation->integration_id,
                'channel'              => $this->conversation->channel,
                'contact_name'         => $this->conversation->contact_name,
                'contact_avatar'       => $this->conversation->contact_avatar,
                'labels'               => $this->conversation->labels ?? [],
                'unread_count'         => $this->conversation->unread_count,
                'last_message_at'      => $this->conversation->last_message_at?->toIso8601String(),
                'last_message_preview' => $this->conversation->last_message_preview,
                'window_expires_at'    => $this->conversation->window_expires_at?->toIso8601String(),
            ],
        ];
    }
}
