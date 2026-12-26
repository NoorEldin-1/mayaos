<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Jobs\ProcessScheduledPostJob;
use App\Models\Organization;
use App\Services\PostService;
use App\Support\Cuid;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PostController extends Controller
{
    public function __construct(private readonly PostService $postService) {}

    public function index(Request $request): JsonResponse
    {
        $org = $this->currentOrg();

        $from = $request->query('from');
        $to   = $request->query('to');

        if ($from && $to) {
            return response()->json(
                $this->postService->calendarPosts($org->id, $from, $to)
            );
        }

        return response()->json(
            $this->postService->forOrganization($org->id)
        );
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'content'        => ['nullable', 'string'],
            'integration_id' => ['nullable', 'string'],
            'published_at'   => ['nullable', 'date'],
            'state'          => ['nullable', 'in:DRAFT,QUEUE'],
            'tags'           => ['nullable', 'array'],
            'tags.*'         => ['uuid'],
            'image'          => ['nullable', 'array'],
            'image.*.id'     => ['nullable', 'uuid'],
            'image.*.url'    => ['nullable', 'string', 'max:2048'],
            'image.*.path'   => ['nullable', 'string', 'max:1024'],
            // Per-platform publish options, keyed by integration identifier.
            'settings'                       => ['nullable', 'array'],
            'settings.tiktok'                => ['nullable', 'array'],
            'settings.tiktok.privacy_level'  => ['nullable', 'string', 'in:PUBLIC_TO_EVERYONE,MUTUAL_FOLLOW_FRIENDS,FOLLOWER_OF_CREATOR,SELF_ONLY'],
            'settings.tiktok.disable_comment'      => ['nullable', 'boolean'],
            'settings.tiktok.disable_duet'         => ['nullable', 'boolean'],
            'settings.tiktok.disable_stitch'       => ['nullable', 'boolean'],
            'settings.tiktok.brand_organic_toggle' => ['nullable', 'boolean'],
            'settings.tiktok.brand_content_toggle' => ['nullable', 'boolean'],
        ]);

        $org = $this->currentOrg();

        $post = $this->postService->createDraft([
            'id'              => Cuid::generate(),
            'organization_id' => $org->id,
            'content'         => $data['content']        ?? null,
            'integration_id'  => $data['integration_id'] ?? null,
            'image'           => $data['image']          ?? null,
            'settings'        => $data['settings']       ?? null,
        ]);

        $publishImmediately = false;

        if (($data['state'] ?? 'DRAFT') === 'QUEUE') {
            if (! empty($data['published_at'])) {
                $publishAt = \Illuminate\Support\Carbon::parse($data['published_at']);
                $post = $this->postService->schedule($post->id, $publishAt->toDateTimeString());

                // If the chosen time is already in the past, publish now instead
                // of waiting for the next cron tick — avoids posts being stuck
                // in QUEUE when users pick a past date or the cron is not set up.
                if ($publishAt->isPast()) {
                    $publishImmediately = true;
                }
            } else {
                // "Post Now" — schedule for now and publish synchronously so
                // the user gets immediate feedback (no cron/queue worker needed).
                $post = $this->postService->schedule($post->id, now()->toDateTimeString());
                $publishImmediately = true;
            }
        }

        if (! empty($data['tags'])) {
            $post->tags()->sync($data['tags']);
        }

        if ($publishImmediately) {
            try {
                ProcessScheduledPostJob::dispatchSync($post->id);
            } catch (\Throwable $e) {
                // Job already called markError($e->getMessage()), so the
                // friendly message is now on the post itself.
                $post = $post->fresh(['tags', 'integration']);
                return response()->json([
                    'message' => $post->error ?? $e->getMessage(),
                    'post'    => $post,
                ], 422);
            }
            $post = $post->fresh(['tags', 'integration']);
        }

        return response()->json($post->load('tags', 'integration'), 201);
    }

    public function show(string $id): JsonResponse
    {
        $org  = $this->currentOrg();
        $post = $this->postService->findOrFail($id);

        abort_unless($post->organization_id === $org->id, 404);

        return response()->json($post->load('tags', 'integration'));
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $org  = $this->currentOrg();
        $post = $this->postService->findOrFail($id);

        abort_unless($post->organization_id === $org->id, 404);

        $data = $request->validate([
            'content'      => ['nullable', 'string'],
            'published_at' => ['nullable', 'date'],
            'state'        => ['nullable', 'in:DRAFT,QUEUE'],
            'tags'         => ['nullable', 'array'],
            'image'        => ['nullable', 'array'],
        ]);

        // tags is a relation, not a column — strip before updating the model
        $columnData = array_diff_key($data, ['tags' => true]);
        $post = $this->postService->update($id, $columnData);

        if (array_key_exists('tags', $data)) {
            $post->tags()->sync($data['tags'] ?? []);
        }

        return response()->json($post->load('tags'));
    }

    public function destroy(string $id): JsonResponse
    {
        $org  = $this->currentOrg();
        $post = $this->postService->findOrFail($id);

        abort_unless($post->organization_id === $org->id, 404);

        $this->postService->delete($id);
        return response()->json(['message' => 'Deleted.']);
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }
}
