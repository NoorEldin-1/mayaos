<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Jobs\GenerateImageJob;
use App\Models\AiImageJob;
use App\Models\Media;
use App\Models\Organization;
use App\Services\AiService;
use App\Services\MediaService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

class AiController extends Controller
{
    public function __construct(
        private readonly AiService   $ai,
        private readonly MediaService $media,
    ) {}

    public function status(): JsonResponse
    {
        return response()->json(['enabled' => $this->ai->isEnabled()]);
    }

    public function generatePosts(Request $request): JsonResponse
    {
        $data = $request->validate([
            'topic'    => ['required', 'string', 'max:500'],
            'platform' => ['nullable', 'string', 'max:50'],
            'count'    => ['nullable', 'integer', 'min:1', 'max:10'],
        ]);

        $posts = $this->ai->generatePosts(
            $data['topic'],
            $data['platform'] ?? 'general',
            $data['count']    ?? 5,
        );

        return response()->json(['posts' => $posts]);
    }

    public function improvePost(Request $request): JsonResponse
    {
        $data = $request->validate([
            'content'  => ['required', 'string', 'max:5000'],
            'platform' => ['nullable', 'string', 'max:50'],
        ]);

        $improved = $this->ai->improvePost($data['content'], $data['platform'] ?? 'general');

        return response()->json(['content' => $improved]);
    }

    /**
     * Kicks off image generation in the background and returns immediately.
     *
     * The actual OpenAI call (which can take 40s+) runs in GenerateImageJob, so
     * this request never blocks long enough to risk a gateway timeout. The client
     * polls imageStatus() until the job is done or failed.
     */
    public function generateImage(Request $request): JsonResponse
    {
        $data = $request->validate([
            'prompt' => ['required', 'string', 'max:1000'],
        ]);

        $org = $this->currentOrg();

        $job = AiImageJob::create([
            'organization_id' => $org->id,
            'user_id'         => $request->user()->id,
            'prompt'          => $data['prompt'],
            'status'          => 'processing',
        ]);

        GenerateImageJob::dispatch($job->id);

        // 202 Accepted: the work has been queued, not finished.
        return response()->json([
            'status'     => 'processing',
            'job_id'     => $job->id,
            'status_url' => url("/api/ai/image-status/{$job->id}"),
        ], 202);
    }

    /**
     * Polled by the client to learn whether a queued image is ready.
     */
    public function imageStatus(string $id): JsonResponse
    {
        $org = $this->currentOrg();
        $job = AiImageJob::where('organization_id', $org->id)->findOrFail($id);

        $payload = [
            'job_id' => $job->id,
            'status' => $job->status, // processing | done | failed
        ];

        if ($job->status === 'done' && $job->media_id) {
            $media = Media::find($job->media_id);
            if ($media) {
                $payload['url']      = $this->media->publicUrl($media);
                $payload['media_id'] = $media->id;
            }
        } elseif ($job->status === 'failed') {
            $payload['error'] = $job->error;
        }

        return response()->json($payload);
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }

    public function extractFromUrl(Request $request): JsonResponse
    {
        $data = $request->validate([
            'url' => ['required', 'string', 'max:2048'],
        ]);

        $text = $this->ai->extractFromUrl($data['url']);

        return response()->json(['content' => $text]);
    }

    public function stream(Request $request): StreamedResponse
    {
        $data = $request->validate([
            'topic'    => ['required', 'string', 'max:500'],
            'platform' => ['nullable', 'string', 'max:50'],
        ]);

        return response()->stream(function () use ($data) {
            $this->ai->streamPostGeneration(
                $data['topic'],
                $data['platform'] ?? 'general',
                function (string $chunk) {
                    echo 'data: ' . json_encode(['text' => $chunk]) . "\n\n";
                    ob_flush();
                    flush();
                }
            );
            echo "data: [DONE]\n\n";
            ob_flush();
            flush();
        }, 200, [
            'Content-Type'      => 'text/event-stream',
            'Cache-Control'     => 'no-cache',
            'X-Accel-Buffering' => 'no',
        ]);
    }
}
