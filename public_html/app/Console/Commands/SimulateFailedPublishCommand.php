<?php

namespace App\Console\Commands;

use App\Mail\PostFailedMail;
use App\Mail\PostPublishedMail;
use App\Models\Post;
use App\Models\User;
use App\Services\NotificationService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Mail;

class SimulateFailedPublishCommand extends Command
{
    protected $signature = 'kha:simulate {state=fail : "fail" or "success"} {--email= : override recipient}';

    protected $description = 'Simulate a post publish outcome — exercises the email + bell notification paths.';

    public function handle(): int
    {
        $state = $this->argument('state');
        if (! in_array($state, ['fail', 'success'], true)) {
            $this->error('state must be "fail" or "success".');
            return self::FAILURE;
        }

        $post = Post::with('integration', 'organization')->latest()->first();
        if (! $post) {
            $this->error('No posts exist in the database to use as a sample.');
            $this->line('Create one in tinker: Post::create([...]) then re-run.');
            return self::FAILURE;
        }

        $owner = null;
        if ($emailArg = $this->option('email')) {
            $owner = User::where('email', $emailArg)->first();
            if (! $owner) {
                $this->error("No user with email {$emailArg}.");
                return self::FAILURE;
            }
        } else {
            $owner = $post->organization?->owner();
        }

        if (! $owner) {
            $this->error('Could not resolve a recipient user.');
            return self::FAILURE;
        }

        if ($state === 'fail') {
            $post->error = 'Simulated failure: provider returned 401 (token expired).';
            Mail::to($owner->email)->queue(new PostFailedMail($post));
            app(NotificationService::class)->notify(
                $owner,
                'post_failed',
                'Simulated: post to ' . ($post->integration->name ?? 'social') . ' failed.',
                '/posts/' . $post->id,
                ['simulated' => true],
            );
            $this->info('✅ Failure simulated. Email queued + bell notification dispatched.');
        } else {
            Mail::to($owner->email)->queue(new PostPublishedMail($post));
            app(NotificationService::class)->notify(
                $owner,
                'post_published',
                'Simulated: post to ' . ($post->integration->name ?? 'social') . ' published.',
                $post->release_url ?? '/posts/' . $post->id,
                ['simulated' => true],
            );
            $this->info('✅ Success simulated. Email queued + bell notification dispatched.');
        }

        $this->line("Recipient: {$owner->email}");
        return self::SUCCESS;
    }
}
