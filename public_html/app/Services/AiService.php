<?php

namespace App\Services;

use App\Support\SsrfGuard;
use Illuminate\Support\Facades\Http;
use OpenAI\Laravel\Facades\OpenAI;

class AiService
{
    private bool $enabled;
    private string $model;
    private string $reasoningModel;
    private string $imageModel;
    private string $imageQuality;
    private string $videoModel;
    private string $videoSize;

    public function __construct()
    {
        $this->enabled        = (bool) config('openai.api_key');
        $this->model          = (string) config('ai.openai.model', 'gpt-5.4-mini');
        $this->reasoningModel = (string) config('ai.openai.reasoning_model', 'gpt-5.5');
        $this->imageModel     = (string) config('ai.openai.image_model', 'gpt-image-2');
        $this->imageQuality   = (string) config('ai.openai.image_quality', 'medium');
        $this->videoModel     = (string) config('ai.openai.video_model', 'sora-2');
        $this->videoSize      = (string) config('ai.openai.video_size', '720x1280');
    }

    public function generatePosts(string $topic, string $platform = 'general', int $count = 5): array
    {
        $this->requireEnabled();

        $systemPrompt = "You are a social media content expert. Generate {$count} engaging posts for {$platform} about the given topic. Return a JSON array of strings.";

        $response = OpenAI::chat()->create([
            'model'    => $this->model,
            'messages' => [
                ['role' => 'system', 'content' => $systemPrompt],
                ['role' => 'user',   'content' => "Topic: {$topic}"],
            ],
            'response_format' => ['type' => 'json_object'],
        ]);

        $content = $response->choices[0]->message->content;
        $data    = json_decode($content, true);

        return $data['posts'] ?? $data['content'] ?? [];
    }

    /**
     * Produce a structured weekly content plan from a brand brief.
     * Uses the flagship reasoning model. Returns an array of plan items:
     *   [ ['channel','content','day_offset','time','pillar','image_prompt'], ... ]
     *
     * @param  array<string,mixed>  $brief     Brand brief (name, voice, audience, goals, pillars).
     * @param  array<int,string>    $channels  Connected channel identifiers to target.
     * @return array<int,array<string,mixed>>
     */
    public function generateContentPlan(array $brief, array $channels, int $perChannel = 4): array
    {
        $this->requireEnabled();

        $channelList = implode(', ', $channels);

        $system = "You are an expert social media strategist. Build a content plan for the upcoming 7 days, "
            . "with EXACTLY {$perChannel} posts per channel — no more, no fewer — for these channels: {$channelList}. "
            . "Match the brand voice, audience, and goals in the brief. Spread posts across different days and times. "
            . 'Respond ONLY as JSON of the form: '
            . '{"posts":[{"channel":"<one of the listed channels>","content":"caption text including relevant hashtags",'
            . '"day_offset":1,"time":"HH:MM","pillar":"the content theme","image_prompt":"a short image description, or empty string if no image"}]}';

        $response = OpenAI::chat()->create([
            'model'    => $this->reasoningModel,
            'messages' => [
                ['role' => 'system', 'content' => $system],
                ['role' => 'user',   'content' => 'Brand brief: ' . json_encode($brief)],
            ],
            'response_format' => ['type' => 'json_object'],
        ]);

        $data  = json_decode($response->choices[0]->message->content ?? '{}', true);
        $posts = $data['posts'] ?? [];

        // Keep only items targeting a known channel.
        return array_values(array_filter($posts, fn ($p) => in_array($p['channel'] ?? null, $channels, true)));
    }

    /**
     * Analyze post performance and return insights + recommendations.
     * Uses the flagship reasoning model.
     *
     * @param  array<string,mixed>            $context  Brand context (brand, goals, pillars).
     * @param  array<int,array<string,mixed>> $rows     Per-post metrics rows.
     * @return array{summary:string,recommendations:array<int,string>}
     */
    public function reviewPerformance(array $context, array $rows): array
    {
        $this->requireEnabled();

        $system = 'You are a social media performance analyst. Given a brand context and a list of '
            . 'published posts with their engagement metrics, identify what is working and what to change. '
            . 'Respond ONLY as JSON: {"summary":"2-4 sentence plain-language summary of what performed best '
            . '(channels, times, themes) and why","recommendations":["concrete next-week change", "..."]}';

        $response = OpenAI::chat()->create([
            'model'    => $this->reasoningModel,
            'messages' => [
                ['role' => 'system', 'content' => $system],
                ['role' => 'user',   'content' => 'Context: ' . json_encode($context) . "\nPosts: " . json_encode($rows)],
            ],
            'response_format' => ['type' => 'json_object'],
        ]);

        $data = json_decode($response->choices[0]->message->content ?? '{}', true) ?: [];

        return [
            'summary'         => (string) ($data['summary'] ?? 'No clear pattern yet.'),
            'recommendations' => array_values(array_filter((array) ($data['recommendations'] ?? []), 'is_string')),
        ];
    }

    public function improvePost(string $content, string $platform = 'general'): string
    {
        $this->requireEnabled();

        $response = OpenAI::chat()->create([
            'model'    => $this->model,
            'messages' => [
                ['role' => 'system', 'content' => "You are a social media copywriter. Improve the following post for {$platform}. Return only the improved text."],
                ['role' => 'user',   'content' => $content],
            ],
        ]);

        return trim($response->choices[0]->message->content ?? $content);
    }

    /**
     * Generate an image and return its raw binary bytes.
     *
     * gpt-image-* models return base64-encoded bytes (no `response_format` param);
     * legacy dall-e models return a URL — both are normalized to raw bytes here.
     */
    public function generateImage(string $prompt): string
    {
        $this->requireEnabled();

        $response = OpenAI::images()->create([
            'model'   => $this->imageModel,
            'prompt'  => $prompt,
            'n'       => 1,
            'size'    => '1024x1024',
            'quality' => $this->imageQuality,
        ]);

        $datum = $response->data[0] ?? null;
        if ($datum === null) {
            throw new \RuntimeException('Image generation returned no data.');
        }

        if ($datum->b64_json !== '') {
            return base64_decode($datum->b64_json);
        }

        if ($datum->url !== '') {
            return Http::withOptions(['allow_redirects' => ['max' => 3]])
                ->timeout(30)
                ->get($datum->url)
                ->body();
        }

        throw new \RuntimeException('Image generation returned neither image data nor a URL.');
    }

    /** Clip lengths sora-2 / sora-2-pro accept (verified against the API). */
    public const VIDEO_SECONDS = [4, 8, 12];

    /**
     * Video quality tiers the user can pick from (portrait 9:16).
     * 1080p (1080x1920) is intentionally absent — the API only accepts up to 1024x1792.
     */
    public const VIDEO_TIERS = [
        '720p'      => ['model' => 'sora-2',     'size' => '720x1280',  'price' => 0.10],
        'pro_1024p' => ['model' => 'sora-2-pro', 'size' => '1024x1792', 'price' => 0.50],
        'pro_1080p' => ['model' => 'sora-2-pro', 'size' => '1080x1920', 'price' => 0.70],
    ];

    /**
     * Generate a short video with Sora and return the raw MP4 bytes.
     *
     * The openai-php SDK has no video resource, so this calls the REST endpoints
     * directly: create the job, poll until completed, then download the MP4.
     * Runs inside a queued job (it blocks for minutes while Sora renders).
     */
    public function generateVideo(string $prompt, int $seconds = 8, ?string $model = null, ?string $size = null): string
    {
        $this->requireEnabled();

        if (! in_array($seconds, self::VIDEO_SECONDS, true)) {
            $seconds = 8;
        }

        $model = $model ?: $this->videoModel;
        $size  = $size  ?: $this->videoSize;

        $apiKey = (string) config('openai.api_key');
        $base   = 'https://api.openai.com/v1';

        // 1) Create the video job.
        $create = Http::withToken($apiKey)->timeout(60)->post($base . '/videos', [
            'model'   => $model,
            'prompt'  => $prompt,
            'size'    => $size,
            'seconds' => (string) $seconds,
        ]);
        if ($create->failed()) {
            throw new \RuntimeException('Sora create failed: ' . ($create->json('error.message') ?? ('HTTP ' . $create->status())));
        }
        $videoId = $create->json('id');
        if (! $videoId) {
            throw new \RuntimeException('Sora did not return a video id.');
        }

        // 2) Poll until the render completes (Sora takes a few minutes).
        $status   = null;
        $deadline = time() + 540; // ~9 minutes
        while (time() < $deadline) {
            sleep(6);
            $poll   = Http::withToken($apiKey)->timeout(30)->get($base . '/videos/' . $videoId);
            $status = $poll->json('status');
            if ($status === 'completed') {
                break;
            }
            if ($status === 'failed') {
                throw new \RuntimeException('Sora generation failed: ' . ($poll->json('error.message') ?? 'unknown error'));
            }
        }
        if ($status !== 'completed') {
            throw new \RuntimeException('Sora video timed out before completing.');
        }

        // 3) Download the finished MP4.
        $content = Http::withToken($apiKey)->timeout(120)->get($base . '/videos/' . $videoId . '/content', ['variant' => 'video']);
        if ($content->failed()) {
            throw new \RuntimeException('Sora download failed: HTTP ' . $content->status());
        }

        return $content->body();
    }

    public function extractFromUrl(string $url): string
    {
        $this->requireEnabled();
        SsrfGuard::assertSafe($url);

        $body = Http::withOptions(['allow_redirects' => ['max' => 3]])
            ->timeout(10)
            ->get($url)
            ->body();
        $text = strip_tags($body);
        $text = preg_replace('/\s+/', ' ', $text);
        $text = trim(substr($text, 0, 3000));

        $response = OpenAI::chat()->create([
            'model'    => $this->model,
            'messages' => [
                ['role' => 'system', 'content' => 'Extract the main content from this webpage text and summarize it in 2-3 paragraphs.'],
                ['role' => 'user',   'content' => $text],
            ],
        ]);

        return trim($response->choices[0]->message->content ?? '');
    }

    public function streamPostGeneration(string $topic, string $platform, callable $onChunk): void
    {
        $this->requireEnabled();

        $stream = OpenAI::chat()->createStreamed([
            'model'    => $this->model,
            'messages' => [
                ['role' => 'system', 'content' => "Generate an engaging {$platform} post about the topic. Be concise and impactful."],
                ['role' => 'user',   'content' => $topic],
            ],
        ]);

        foreach ($stream as $response) {
            $delta = $response->choices[0]->delta->content ?? '';
            if ($delta !== '') {
                $onChunk($delta);
            }
        }
    }

    public function isEnabled(): bool
    {
        return $this->enabled;
    }

    private function requireEnabled(): void
    {
        if (! $this->enabled) {
            throw new \RuntimeException('AI features require an OpenAI API key (OPENAI_API_KEY).');
        }
    }
}
