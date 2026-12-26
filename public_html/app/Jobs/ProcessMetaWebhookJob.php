<?php

namespace App\Jobs;

use App\Services\Messaging\InboundMessageService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * Parses a Meta messaging webhook batch (WhatsApp / Messenger / Instagram),
 * persists conversations + messages, and broadcasts new inbound messages to the
 * open inbox. Runs off the request so the webhook returns 200 immediately.
 */
class ProcessMetaWebhookJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 3;
    public int $timeout = 60;

    /** @param array<string,mixed> $payload */
    public function __construct(private readonly array $payload) {}

    public function handle(InboundMessageService $service): void
    {
        $service->process($this->payload);
    }
}
