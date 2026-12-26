<?php

namespace App\Http\Controllers\Api;

use App\Events\MessageReceived;
use App\Http\Controllers\Controller;
use App\Integrations\Contracts\MessagingProvider;
use App\Integrations\IntegrationManager;
use App\Models\Conversation;
use App\Models\Integration;
use App\Models\Message;
use App\Models\Organization;
use App\Repositories\IntegrationRepository;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/**
 * Omnichannel inbox API — lists messaging connections + conversations, fetches
 * and sends messages, and marks conversations with labels. Reads only the three
 * standalone messaging connections (whatsapp, messenger, instagram_dm).
 */
class ConversationController extends Controller
{
    public function __construct(private readonly IntegrationManager $manager) {}

    /**
     * The connected messaging accounts — these are the top tabs (All + one per
     * account, each with an unread/total count).
     */
    public function accounts(): JsonResponse
    {
        $org = $this->currentOrg();

        $accounts = Integration::where('organization_id', $org->id)
            ->whereIn('identifier', IntegrationRepository::MESSAGING_IDENTIFIERS)
            ->get()
            ->map(fn (Integration $i) => [
                'id'       => $i->id,
                'name'     => $i->name,
                'channel'  => $this->channelFor($i->identifier),
                'disabled' => (bool) $i->disabled,
                'total'    => Conversation::where('integration_id', $i->id)->count(),
                'unread'   => Conversation::where('integration_id', $i->id)->where('unread_count', '>', 0)->count(),
            ])
            ->values();

        return response()->json([
            'accounts' => $accounts,
            'labels'   => Conversation::LABELS,
        ]);
    }

    /**
     * Conversation list. Filters: `account` (integration id), `labels[]`
     * (multi-select — matches conversations carrying ANY of them), `search`.
     */
    public function index(Request $request): JsonResponse
    {
        $org = $this->currentOrg();

        $query = Conversation::where('conversations.organization_id', $org->id)
            ->whereIn('integration_id', $this->messagingIntegrationIds($org->id));

        if ($request->filled('account')) {
            $query->where('integration_id', $request->string('account'));
        }

        if ($request->filled('search')) {
            $term = '%'.$request->string('search').'%';
            $query->where(fn ($q) => $q
                ->where('contact_name', 'like', $term)
                ->orWhere('contact_id', 'like', $term)
                ->orWhere('last_message_preview', 'like', $term));
        }

        // Multi-select label filter — match conversations carrying ANY selected
        // label (OR group). Only known preset labels are honoured.
        $labels = array_values(array_intersect((array) $request->input('labels', []), Conversation::LABELS));
        if ($labels !== []) {
            $query->where(function ($q) use ($labels) {
                foreach ($labels as $label) {
                    $q->orWhereJsonContains('labels', $label);
                }
            });
        }

        $conversations = $query->orderByDesc('last_message_at')
            ->limit(200)
            ->get()
            ->map(fn (Conversation $c) => $this->conversationPayload($c));

        return response()->json(['conversations' => $conversations]);
    }

    /**
     * Tiny change-digest for polling. The inbox hits this every second; it must
     * stay cheap (two aggregates, no row hydration) so the client can detect new
     * activity instantly and only fetch the heavy payloads when something
     * actually changed.
     */
    public function state(Request $request): JsonResponse
    {
        $org = $this->currentOrg();
        $ids = $this->messagingIntegrationIds($org->id);

        $digest = Conversation::whereIn('integration_id', $ids)
            ->selectRaw('MAX(last_message_at) as latest, COUNT(*) as total, COALESCE(SUM(unread_count),0) as unread')
            ->first();

        $lastMessageId = null;
        if ($request->filled('conversation_id')) {
            $conversationId = Conversation::where('id', $request->string('conversation_id'))
                ->where('organization_id', $org->id)
                ->value('id');

            if ($conversationId) {
                $lastMessageId = Message::where('conversation_id', $conversationId)
                    ->orderByDesc('created_at')
                    ->orderByDesc('id')
                    ->value('id');
            }
        }

        return response()->json([
            // Any new/updated conversation moves `latest` forward.
            'latest'                       => $digest?->latest,
            'total'                        => (int) ($digest?->total ?? 0),
            'unread'                       => (int) ($digest?->unread ?? 0),
            'conversation_last_message_id' => $lastMessageId,
        ]);
    }

    /**
     * Messages of one conversation (oldest first) + marks it read.
     */
    public function messages(string $id): JsonResponse
    {
        $conversation = $this->findConversation($id);

        $messages = $conversation->messages()->get()->map(fn (Message $m) => $this->messagePayload($m));

        if ($conversation->unread_count > 0) {
            $conversation->update(['unread_count' => 0]);
        }

        return response()->json([
            'conversation' => $this->conversationPayload($conversation),
            'messages'     => $messages,
        ]);
    }

    /**
     * Send a reply in a conversation. Attempts the platform send; stores the
     * outbound message with whatever status (sent/failed) came back and
     * surfaces any platform error (e.g. window closed).
     */
    public function send(Request $request, string $id): JsonResponse
    {
        $data = $request->validate([
            'body'                 => ['nullable', 'string', 'max:4096'],
            'attachments'          => ['nullable', 'array'],
            'attachments.*.url'    => ['required_with:attachments', 'string', 'max:2048'],
            'attachments.*.kind'   => ['nullable', 'string', 'max:32'],
        ]);

        if (empty($data['body']) && empty($data['attachments'])) {
            return response()->json(['message' => 'Nothing to send.'], 422);
        }

        $conversation = $this->findConversation($id);
        $message      = $this->dispatchSend($conversation, $data, (string) $request->user()->id);

        return response()->json(['message' => $this->messagePayload($message)], $message->status === 'failed' ? 502 : 201);
    }

    /**
     * Compose — send one message to several existing customers at once. Each
     * recipient is an existing conversation id (the compose popup lists every
     * customer that has a chat in the inbox).
     */
    public function compose(Request $request): JsonResponse
    {
        $data = $request->validate([
            'conversation_ids'   => ['required', 'array', 'min:1'],
            'conversation_ids.*' => ['string'],
            'body'               => ['required', 'string', 'max:4096'],
        ]);

        $results = [];
        foreach ($data['conversation_ids'] as $conversationId) {
            $conversation = Conversation::where('id', $conversationId)
                ->where('organization_id', $this->currentOrg()->id)
                ->first();

            if (! $conversation) {
                $results[] = ['conversation_id' => $conversationId, 'status' => 'failed', 'error' => 'Not found.'];
                continue;
            }

            $message   = $this->dispatchSend($conversation, ['body' => $data['body']], (string) $request->user()->id);
            $results[] = [
                'conversation_id' => $conversationId,
                'status'          => $message->status,
                'error'           => $message->error,
            ];
        }

        return response()->json(['results' => $results]);
    }

    /**
     * Stream a WhatsApp attachment.
     *
     * Messenger and Instagram hand us a public CDN url the browser can load
     * directly, but WhatsApp only sends a media *id* whose bytes require an
     * authenticated request — so those attachments have to be proxied through
     * here or they cannot be displayed at all.
     */
    public function media(Request $request, string $id, int $index): Response|JsonResponse
    {
        $message = Message::where('id', $id)
            ->where('organization_id', $this->currentOrg()->id)
            ->first();

        abort_if($message === null, 404);

        $attachment = ($message->attachments ?? [])[$index] ?? null;
        $mediaId    = $attachment['id'] ?? null;
        abort_if($mediaId === null, 404);

        $integration = $message->conversation?->integration;
        abort_if($integration === null, 404);

        $token   = $integration->access_token;
        $version = (string) config('services.whatsapp.graph_version', 'v22.0');
        $version = str_starts_with($version, 'v') ? $version : 'v'.$version;

        // Two hops: resolve the id to a short-lived url, then fetch it with the token.
        $meta = Http::withToken($token)->get("https://graph.facebook.com/{$version}/{$mediaId}");
        if ($meta->failed() || ! ($url = $meta->json()['url'] ?? null)) {
            return response()->json(['message' => 'Media unavailable.'], 404);
        }

        $binary = Http::withToken($token)->timeout(30)->get($url);
        if ($binary->failed()) {
            return response()->json(['message' => 'Media unavailable.'], 404);
        }

        return response($binary->body(), 200, [
            'Content-Type'   => $meta->json()['mime_type'] ?? $binary->header('Content-Type') ?: 'application/octet-stream',
            'Content-Length' => (string) strlen($binary->body()),
            'Accept-Ranges'  => 'bytes',
            'Cache-Control'  => 'private, max-age=3600',
        ]);
    }

    /**
     * Relay an agent's "typing…" state to the customer on the platform.
     * Fire-and-forget: cosmetic, so failures are never surfaced.
     */
    public function typing(Request $request, string $id): JsonResponse
    {
        $data = $request->validate([
            'typing' => ['required', 'boolean'],
        ]);

        $conversation = $this->findConversation($id);
        $integration  = $conversation->integration;

        if ($integration && ! $integration->disabled) {
            $provider = $this->manager->get($integration->identifier);
            if ($provider instanceof MessagingProvider) {
                $provider->sendTypingIndicator($integration, $conversation, $data['typing']);
            }
        }

        return response()->json(['ok' => true]);
    }

    /**
     * Mark a conversation with labels (multi-select from the fixed preset set).
     * Replaces the full set — the marking bar sends the complete selection.
     */
    public function updateLabels(Request $request, string $id): JsonResponse
    {
        $data = $request->validate([
            'labels'   => ['present', 'array'],
            'labels.*' => ['string', 'in:'.implode(',', Conversation::LABELS)],
        ]);

        $conversation = $this->findConversation($id);
        $conversation->update(['labels' => array_values(array_unique($data['labels']))]);

        return response()->json(['conversation' => $this->conversationPayload($conversation)]);
    }

    // ---------------------------------------------------------------- helpers

    private function dispatchSend(Conversation $conversation, array $payload, string $userId): Message
    {
        $integration = $conversation->integration;
        $result      = ['provider_message_id' => null, 'status' => 'failed', 'error' => 'Connection unavailable.'];

        if ($integration && ! $integration->disabled) {
            $provider = $this->manager->get($integration->identifier);
            if ($provider instanceof MessagingProvider) {
                $result = $provider->sendMessage($integration, $conversation, $payload);
            }
        }

        $message = Message::create([
            'conversation_id'     => $conversation->id,
            'organization_id'     => $conversation->organization_id,
            'direction'           => 'out',
            'provider_message_id' => $result['provider_message_id'] ?? null,
            'sender_user_id'      => $userId,
            'type'                => empty($payload['attachments']) ? 'text' : ($payload['attachments'][0]['kind'] ?? 'file'),
            'body'                => $payload['body'] ?? null,
            'attachments'         => $payload['attachments'] ?? null,
            'status'              => $result['status'],
            'error'               => $result['error'] ?? null,
            'sent_at'             => now(),
        ]);

        if ($result['status'] !== 'failed') {
            $conversation->update([
                'last_message_at'      => now(),
                'last_message_preview' => Str::limit((string) ($payload['body'] ?? 'Attachment'), 200),
            ]);
        }

        broadcast(new MessageReceived($message, $conversation->fresh()));

        return $message;
    }

    private function findConversation(string $id): Conversation
    {
        $conversation = Conversation::where('id', $id)
            ->where('organization_id', $this->currentOrg()->id)
            ->first();

        abort_if($conversation === null, 404, 'Conversation not found.');

        return $conversation;
    }

    /** @return array<int,string> */
    private function messagingIntegrationIds(string $orgId): array
    {
        return Integration::where('organization_id', $orgId)
            ->whereIn('identifier', IntegrationRepository::MESSAGING_IDENTIFIERS)
            ->pluck('id')
            ->all();
    }

    private function conversationPayload(Conversation $c): array
    {
        return [
            'id'                   => $c->id,
            'integration_id'       => $c->integration_id,
            'account_name'         => $c->integration?->name,
            'channel'              => $c->channel,
            'contact_id'           => $c->contact_id,
            'contact_name'         => $c->contact_name ?: $this->fallbackName($c),
            'contact_avatar'       => $c->contact_avatar,
            'labels'               => $c->labels ?? [],
            'unread_count'         => $c->unread_count,
            'last_message_at'      => $c->last_message_at?->toIso8601String(),
            'last_message_preview' => $c->last_message_preview,
            'window_open'          => $c->isWindowOpen(),
            // When the CUSTOMER last wrote. Meta exposes no presence/last-seen
            // for any of the three channels, so this is the closest real signal
            // of how fresh a conversation is. Derived from the reply window,
            // which is stamped at now+24h on every inbound message.
            'last_inbound_at'      => $c->window_expires_at?->copy()->subHours(24)->toIso8601String(),
        ];
    }

    private function messagePayload(Message $m): array
    {
        // WhatsApp attachments carry only a media id, so hand the client a proxy
        // url it can load; Messenger/Instagram already include a public url.
        $attachments = collect($m->attachments ?? [])
            ->map(function (array $a, int $i) use ($m) {
                if (empty($a['url']) && ! empty($a['id'])) {
                    $a['url'] = url("/api/inbox/media/{$m->id}/{$i}");
                }

                return $a;
            })
            ->all();

        return [
            'id'          => $m->id,
            'direction'   => $m->direction,
            'type'        => $m->type,
            'body'        => $m->body,
            'attachments' => $attachments ?: null,
            'status'      => $m->status,
            'error'       => $m->error,
            'created_at'  => $m->created_at?->toIso8601String(),
        ];
    }

    /** Only used when Meta withheld the real name (rare). */
    private function fallbackName(Conversation $c): string
    {
        return match ($c->channel) {
            'whatsapp'  => $c->contact_id,
            'instagram' => 'Instagram user',
            'messenger' => 'Messenger user',
            default     => 'Unknown',
        };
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

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');

        return $org;
    }
}
