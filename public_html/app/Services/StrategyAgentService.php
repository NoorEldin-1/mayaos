<?php

namespace App\Services;

use App\Enums\PostState;
use App\Models\Integration;
use App\Models\MarketingStrategy;
use App\Models\StrategyRun;
use App\Support\Cuid;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * Phase 1 Marketing Strategy agent.
 *
 * Given an organization's brand brief, asks the reasoning model for a structured
 * weekly content plan, then materializes it into DRAFT posts (tagged source=agent)
 * that flow through the existing scheduling/publish pipeline once approved.
 * A capped number of posts also get an AI image generated inline.
 */
class StrategyAgentService
{
    /** Max OPTIONAL images per plan run (bounds job time + cost). Required-media channels are exempt. */
    private const MAX_IMAGES_PER_RUN = 3;

    /** Channels that cannot publish a text-only post — they must get media (image or video). */
    private const MEDIA_REQUIRED_CHANNELS = ['tiktok', 'instagram', 'youtube'];

    public function __construct(
        private readonly AiService    $ai,
        private readonly PostService  $posts,
        private readonly MediaService $media,
    ) {}

    public function plan(MarketingStrategy $strategy, StrategyRun $run): void
    {
        $integrations = Integration::where('organization_id', $strategy->organization_id)
            ->where('disabled', false)
            ->whereIn('identifier', $strategy->channels ?? [])
            ->get();

        if ($integrations->isEmpty()) {
            throw new \RuntimeException('No connected channels match this strategy. Connect a channel and select it in the strategy first.');
        }

        $brief = [
            'brand_name'  => $strategy->brand_name,
            'brand_voice' => $strategy->brand_voice,
            'audience'    => $strategy->audience,
            'goals'       => $strategy->goals,
            'pillars'     => $strategy->pillars,
        ];

        $perChannel = max(1, (int) $strategy->weekly_cadence);

        $plan = $this->ai->generateContentPlan(
            $brief,
            $integrations->pluck('identifier')->all(),
            $perChannel,
        );

        // Hard cap: keep at most $perChannel items per channel. weekly_cadence is
        // authoritative — the model is only hinted and can over-produce.
        $plan = $this->capPerChannel($plan, $perChannel);

        $auto = $strategy->autopilot === 'auto';

        // ── Pass 1: create ALL text drafts first ──────────────────────────────
        // Done up front (and committed) so the drafts always appear in the review
        // list within seconds — even when this runs synchronously in the request
        // and a later image step is cut short by a server timeout.
        $created = []; // [ ['post'=>Post, 'image_prompt'=>string], ... ]

        foreach ($plan as $item) {
            $integration = $integrations->firstWhere('identifier', $item['channel'] ?? null);
            if (! $integration) {
                continue;
            }

            $publishAt = Carbon::now()
                ->addDays((int) ($item['day_offset'] ?? 1))
                ->setTimeFromTimeString($this->safeTime($item['time'] ?? '10:00'));

            $post = $this->posts->createDraft([
                'id'              => Cuid::generate(),
                'organization_id' => $strategy->organization_id,
                'strategy_id'     => $strategy->id,
                'source'          => 'agent',
                'integration_id'  => $integration->id,
                'content'         => (string) ($item['content'] ?? ''),
                'published_at'    => $publishAt->toDateTimeString(),
                'state'           => PostState::DRAFT,
            ]);

            $mediaRequired = in_array($integration->identifier, self::MEDIA_REQUIRED_CHANNELS, true);

            // Autopilot: schedule text-capable platforms now. Media-required ones
            // (TikTok/Instagram/YouTube) are scheduled by their media job after the
            // image/video attaches — never auto-published without media.
            if ($auto && ! $mediaRequired) {
                $this->posts->schedule($post->id, $publishAt->toDateTimeString());
            }

            $created[] = [
                'post'           => $post,
                'channel'        => $integration->identifier,
                'media_required' => $mediaRequired,
                'publish_at'     => $publishAt->toDateTimeString(),
                'image_prompt'   => trim((string) ($item['image_prompt'] ?? '')),
            ];
        }

        // Mark the run done as soon as the drafts exist — anything after this
        // (images) is a best-effort enhancement and must never fail the run.
        $run->update([
            'status'        => 'done',
            'posts_created' => count($created),
            'data'          => ['post_ids' => array_map(fn ($c) => $c['post']->id, $created), 'autopilot' => $auto],
            'summary'       => 'Drafted ' . count($created) . ' post(s) across ' . $integrations->count() . ' channel(s). '
                . ($auto ? 'Autopilot scheduled them automatically.' : 'Review and approve them in your calendar.'),
        ]);

        // ── Pass 2: allocate media per the strategy's chosen counts ───────────
        // Videos first (to the top video-priority posts), then images to the next
        // posts that didn't get a video. Each media item is its own job (own
        // timeout + retries). A media-required post that gets no media stays a
        // DRAFT — the approval guard blocks publishing it without media.
        $total   = count($created);
        $videoN  = $strategy->video_enabled ? min(max(0, (int) $strategy->video_count), $total) : 0;
        $imageN  = $strategy->image_enabled ? min(max(0, (int) ($strategy->image_count ?? $total)), $total) : 0;
        $seconds = in_array((int) $strategy->video_seconds, \App\Services\AiService::VIDEO_SECONDS, true)
            ? (int) $strategy->video_seconds
            : 8;

        // Resolve the chosen video quality tier → Sora model + resolution.
        $tier      = \App\Services\AiService::VIDEO_TIERS[$strategy->video_quality] ?? \App\Services\AiService::VIDEO_TIERS['720p'];
        $videoModel = $tier['model'];
        $videoSize  = $tier['size'];

        // 1) Videos — prioritise YouTube (needs video), then TikTok, then the rest.
        $videoOrder = $created;
        usort($videoOrder, fn ($a, $b) => $this->videoRank($a['channel']) <=> $this->videoRank($b['channel']));
        $videoAssigned = [];
        foreach (array_slice($videoOrder, 0, $videoN) as $c) {
            $videoAssigned[$c['post']->id] = true;
            $prompt = $c['image_prompt'] !== '' ? $c['image_prompt'] : $this->fallbackVideoPrompt((string) $c['post']->content);
            \App\Jobs\GenerateDraftVideoJob::dispatch(
                $c['post']->id,
                $prompt,
                $seconds,
                $auto && $c['media_required'],
                $c['publish_at'],
                $videoModel,
                $videoSize,
            );
        }

        // 2) Images — to posts without a video. YouTube is excluded (an image can't
        //    satisfy YouTube). Prioritise TikTok/Instagram (which need media).
        $imageOrder = array_values(array_filter(
            $created,
            fn ($c) => ! isset($videoAssigned[$c['post']->id]) && $c['channel'] !== 'youtube',
        ));
        usort($imageOrder, fn ($a, $b) => $this->imageRank($a['channel']) <=> $this->imageRank($b['channel']));
        foreach (array_slice($imageOrder, 0, $imageN) as $c) {
            $prompt = $c['image_prompt'] !== '' ? $c['image_prompt'] : $this->fallbackImagePrompt((string) $c['post']->content);
            \App\Jobs\GenerateDraftImageJob::dispatch(
                $c['post']->id,
                $prompt,
                $auto && $c['media_required'],
                $c['publish_at'],
            );
        }
    }

    /** Lower = higher priority for a video slot. */
    private function videoRank(?string $channel): int
    {
        return ['youtube' => 0, 'tiktok' => 1, 'instagram' => 2][$channel] ?? 3;
    }

    /** Lower = higher priority for an image slot. */
    private function imageRank(?string $channel): int
    {
        return ['tiktok' => 0, 'instagram' => 1][$channel] ?? 2;
    }

    /** Build a video prompt from a caption when the plan didn't supply one. */
    private function fallbackVideoPrompt(string $content): string
    {
        $excerpt = trim(mb_substr(preg_replace('/\s+/', ' ', $content), 0, 180));

        return $excerpt === ''
            ? 'A short, dynamic vertical social media video for a brand post.'
            : 'A short, dynamic vertical social media video illustrating: ' . $excerpt;
    }

    /**
     * Keep at most $perChannel plan items per channel (preserving order).
     *
     * @param  array<int,array<string,mixed>>  $plan
     * @return array<int,array<string,mixed>>
     */
    private function capPerChannel(array $plan, int $perChannel): array
    {
        $counts = [];
        $kept   = [];

        foreach ($plan as $item) {
            $channel = $item['channel'] ?? null;
            if ($channel === null) {
                continue;
            }
            $counts[$channel] = ($counts[$channel] ?? 0) + 1;
            if ($counts[$channel] <= $perChannel) {
                $kept[] = $item;
            }
        }

        return $kept;
    }

    /** Build an image prompt from a caption when a required channel lacks one. */
    private function fallbackImagePrompt(string $content): string
    {
        $excerpt = trim(mb_substr(preg_replace('/\s+/', ' ', $content), 0, 180));

        return $excerpt === ''
            ? 'A clean, modern, eye-catching social media graphic for a brand post.'
            : 'A clean, modern, eye-catching social media graphic illustrating: ' . $excerpt;
    }

    /**
     * Review published-post performance and produce insights + recommendations.
     * Reads real metrics from post_metrics (populated by IngestPostMetricsJob).
     */
    public function review(MarketingStrategy $strategy, StrategyRun $run): void
    {
        $posts = \App\Models\Post::where('organization_id', $strategy->organization_id)
            ->where('source', 'agent')
            ->where('state', PostState::PUBLISHED)
            ->whereHas('metric')
            ->with('metric', 'integration')
            ->orderByDesc('published_at')
            ->limit(60)
            ->get();

        if ($posts->isEmpty()) {
            $run->update([
                'status'  => 'done',
                'summary' => 'No performance data yet. Once posts are published and metrics are collected, '
                    . 'run a review to get insights.',
                'data'    => ['recommendations' => []],
            ]);
            return;
        }

        $rows = $posts->map(fn ($p) => [
            'channel'  => $p->integration?->identifier,
            'when'     => optional($p->published_at)?->format('D H:i'),
            'reach'    => $p->metric->reach,
            'likes'    => $p->metric->likes,
            'comments' => $p->metric->comments,
            'shares'   => $p->metric->shares,
            'clicks'   => $p->metric->clicks,
            'excerpt'  => mb_substr((string) $p->content, 0, 80),
        ])->all();

        $insights = $this->ai->reviewPerformance([
            'brand'   => $strategy->brand_name,
            'goals'   => $strategy->goals,
            'pillars' => $strategy->pillars,
        ], $rows);

        $run->update([
            'status'  => 'done',
            'summary' => $insights['summary'],
            'data'    => $insights + ['posts_analyzed' => $posts->count()],
        ]);
    }

    /** Guard against malformed times from the model. */
    private function safeTime(string $time): string
    {
        return preg_match('/^([01]?\d|2[0-3]):[0-5]\d$/', $time) ? $time : '10:00';
    }
}
