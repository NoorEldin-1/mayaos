<?php

namespace App\Http\Controllers;

use App\Jobs\ProcessMetaWebhookJob;
use App\Services\Messaging\InboundMessageService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;

/**
 * Single inbound webhook for the three messaging channels (WhatsApp, Messenger,
 * Instagram DMs). Meta delivers every incoming message and delivery/read status
 * here. The same URL + verify token is configured on all three use cases in the
 * Meta app dashboard.
 */
class MetaWebhookController extends Controller
{
    /**
     * GET — Meta's one-time verification handshake. Echoes hub.challenge back
     * verbatim (as plain text) when the verify token matches ours.
     */
    public function verify(Request $request): Response
    {
        $mode      = $request->query('hub_mode');
        $token     = $request->query('hub_verify_token');
        $challenge = $request->query('hub_challenge');

        $expected = (string) config('services.meta_messaging.verify_token');

        if ($mode === 'subscribe' && $expected !== '' && hash_equals($expected, (string) $token)) {
            return response((string) $challenge, 200)
                ->header('Content-Type', 'text/plain');
        }

        return response('Forbidden', 403);
    }

    /**
     * POST — an event batch. We validate the signature over the raw body, then
     * queue the parse/persist/broadcast work so Meta always gets a fast 200
     * (it retries on timeouts/non-200 and disables the webhook after repeated
     * failures).
     */
    public function handle(Request $request, InboundMessageService $service): JsonResponse
    {
        $raw = $request->getContent();

        if (! $this->signatureValid($request, $raw)) {
            Log::warning('meta.webhook.invalid_signature');

            return response()->json(['error' => 'invalid signature'], 403);
        }

        $payload = json_decode($raw, true);

        if (is_array($payload)) {
            // Handled inline rather than queued: persisting a message is a couple
            // of DB writes and finishes in milliseconds, whereas this deployment's
            // queue worker is driven by the every-minute scheduler — queueing here
            // added up to a minute of latency before a message reached the inbox.
            try {
                $service->process($payload);
            } catch (\Throwable $e) {
                // Never drop the event: fall back to the queue so it is retried
                // out of band, and still 200 so Meta does not resend the batch.
                Log::error('meta.webhook.inline_failed', ['error' => $e->getMessage()]);
                ProcessMetaWebhookJob::dispatch($payload);
            }
        }

        // Always 200, even for shapes we ignore — anything else makes Meta retry.
        return response()->json(['received' => true]);
    }

    /**
     * Verify the X-Hub-Signature-256 header: sha256 HMAC of the raw body keyed
     * with the app secret. Meta signs every POST with it.
     */
    private function signatureValid(Request $request, string $raw): bool
    {
        $header = (string) $request->header('X-Hub-Signature-256', '');

        if (! str_starts_with($header, 'sha256=')) {
            return false;
        }

        // Channels can belong to different app identities (Instagram Login has
        // its own secret), so a delivery is valid if it matches any configured
        // secret — not just the Facebook app's.
        $secrets = (array) config('services.meta_messaging.app_secrets', []);
        if ($secrets === []) {
            $secrets = array_filter([(string) config('services.meta_messaging.app_secret')]);
        }

        foreach ($secrets as $secret) {
            if ($secret !== '' && hash_equals('sha256='.hash_hmac('sha256', $raw, (string) $secret), $header)) {
                return true;
            }
        }

        return false;
    }
}
