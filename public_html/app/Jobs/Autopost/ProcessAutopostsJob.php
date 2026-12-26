<?php

namespace App\Jobs\Autopost;

use App\Models\Autopost;
use App\Models\Post;
use App\Services\AiService;
use App\Support\Cuid;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

class ProcessAutopostsJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 1;
    public int $timeout = 120;

    public function handle(AiService $ai): void
    {
        Autopost::where('active', true)->each(function (Autopost $autopost) use ($ai) {
            try {
                $this->processOne($autopost, $ai);
            } catch (\Throwable $e) {
                Log::error("AutoPost {$autopost->id} failed: " . $e->getMessage());
            }
        });
    }

    private function processOne(Autopost $autopost, AiService $ai): void
    {
        $items = $this->fetchRss($autopost->url);

        foreach ($items as $item) {
            if (! empty($autopost->last_url) && $item['link'] === $autopost->last_url) {
                break;
            }

            $content = $autopost->generate_content && $ai->isEnabled()
                ? implode("\n\n", $ai->generatePosts($item['description'] ?? $item['title'], 'general', 1))
                : ($item['description'] ?? $item['title']);

            $integrations = is_array($autopost->integrations)
                ? $autopost->integrations
                : json_decode($autopost->integrations ?? '[]', true);

            foreach ($integrations as $integrationId) {
                Post::create([
                    'id'              => Cuid::generate(),
                    'organization_id' => $autopost->organization_id,
                    'integration_id'  => $integrationId,
                    'content'         => $content,
                    'state'           => 'QUEUE',
                    'published_at'    => now()->addMinutes(5),
                    'notify'          => false,
                ]);
            }

            $autopost->update(['last_url' => $item['link']]);
            break; // Process one new item per run
        }
    }

    private function fetchRss(string $url): array
    {
        $xml = Http::timeout(15)->get($url)->body();

        libxml_use_internal_errors(true);
        $feed  = simplexml_load_string($xml);
        $items = [];

        if ($feed === false) {
            return [];
        }

        $channel = $feed->channel ?? $feed;

        foreach ($channel->item as $item) {
            $items[] = [
                'title'       => (string) $item->title,
                'link'        => (string) $item->link,
                'description' => strip_tags((string) $item->description),
            ];
        }

        return $items;
    }
}
