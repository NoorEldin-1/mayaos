<?php

namespace App\Services;

use App\Events\NotificationCreated;
use App\Models\User;
use App\Models\UserNotification;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

class NotificationService
{
    /**
     * Create an in-app notification, broadcast it in realtime, and fan out to
     * configured side-channels (Slack) for critical events.
     */
    public function notify(
        User $user,
        string $type,
        string $content,
        ?string $url = null,
        array $data = [],
    ): UserNotification {
        $notif = UserNotification::create([
            'user_id'         => $user->id,
            'organization_id' => $user->organizations()->first()?->id,
            'content'         => $content,
            'type'            => $type,
            'url'             => $url,
            'data'            => $data,
        ]);

        \broadcast(new NotificationCreated($notif));

        // Operational alerts for failures also page Slack when configured.
        if ($type === 'post_failed') {
            $this->maybePostToSlack($user, $content, $data);
        }

        return $notif;
    }

    private function maybePostToSlack(User $user, string $content, array $data): void
    {
        $token   = config('services.slack.notifications.bot_user_oauth_token');
        $channel = config('services.slack.notifications.channel');
        if (! $token || ! $channel) {
            return;
        }

        try {
            Http::withToken($token)
                ->timeout(5)
                ->post('https://slack.com/api/chat.postMessage', [
                    'channel' => $channel,
                    'text'    => "⚠️ Kha Marketing publish failure for {$user->email}: {$content}",
                    'blocks'  => [
                        [
                            'type' => 'section',
                            'text' => ['type' => 'mrkdwn', 'text' => "*Kha Marketing publish failure*\n>{$content}\n_User: {$user->email}_"],
                        ],
                    ],
                ]);
        } catch (\Throwable $e) {
            Log::warning('Slack notification failed', ['error' => $e->getMessage()]);
        }
    }
}
