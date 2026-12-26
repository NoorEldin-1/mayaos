<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Dispatch scheduled posts every minute
Schedule::command('posts:dispatch-scheduled')->everyMinute();

// AutoPost RSS — hourly
Schedule::job(new \App\Jobs\Autopost\ProcessAutopostsJob())->hourly();

// Keep integration tokens fresh so connections stay alive until the user disconnects.
Schedule::job(new \App\Jobs\RefreshIntegrationTokensJob())->daily();

// Meta shares one grant per (app, Facebook user): flag cards a later login cut off.
Schedule::command('integrations:check-meta-grants')->dailyAt('04:15');

// Marketing Strategy agent — collect metrics daily, plan/review weekly (Mondays 08:00)
Schedule::job(new \App\Jobs\IngestPostMetricsJob())->daily();

// Page Insights — account-level daily snapshot. Runs early so the numbers are
// in place before anyone opens the tab, and so follower history accumulates
// even on days nobody looks.
Schedule::job(new \App\Jobs\IngestPageMetricsJob())->dailyAt('03:30');
Schedule::command('strategy:run-weekly')->weeklyOn(1, '08:00');

// Queue worker (no Supervisor available): a self-restarting worker driven by the
// every-minute scheduler. It drains the queue then exits; withoutOverlapping keeps
// a single instance. timeout 280s < DB_QUEUE_RETRY_AFTER (300s) so no double-runs.
Schedule::command('queue:work --stop-when-empty --tries=1 --timeout=900 --sleep=2')
    ->everyMinute()
    ->withoutOverlapping()
    ->runInBackground();

// Reverb websocket server (same no-Supervisor pattern as the queue worker above).
// It runs indefinitely, so withoutOverlapping holds the mutex for as long as the
// process lives and the every-minute tick only restarts it after a crash.
// Without this, broadcasts fail with "connection refused" and the inbox has to
// fall back to polling. Bound to localhost — the web server proxies wss/ to it.
//
// withoutOverlapping's mutex expires after 24h, after which every tick tried to
// start a second server and logged EADDRINUSE each minute. So also skip the
// tick whenever something is already listening on the port.
Schedule::command('reverb:start --host=127.0.0.1 --port=8080')
    ->everyMinute()
    ->skip(function (): bool {
        $socket = @fsockopen('127.0.0.1', 8080, $errno, $errstr, 1);
        if ($socket === false) {
            return false;
        }
        fclose($socket);

        return true;
    })
    ->withoutOverlapping()
    ->runInBackground();
