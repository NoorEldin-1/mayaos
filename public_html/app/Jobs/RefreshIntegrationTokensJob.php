<?php

namespace App\Jobs;

use App\Integrations\IntegrationManager;
use App\Models\Integration;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/**
 * Keeps every connected integration alive until the user disconnects it.
 *
 * Platforms control token expiry — we can't make a token literally eternal — but
 * we can refresh it *before* it lapses so the connection never goes stale. Each
 * provider's refreshToken() exchanges the refresh token for a fresh access token
 * (and persists it). Run daily, this keeps refreshable connections alive
 * indefinitely. Tokens with no expiry (e.g. Facebook page tokens) are left as-is.
 *
 * Note: this cannot revive a connection whose refresh token has already fully
 * expired or been revoked by the platform, or one connected with the wrong
 * permissions — those still require the user to reconnect.
 */
class RefreshIntegrationTokensJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 1;
    public int $timeout = 300;

    public function handle(IntegrationManager $manager): void
    {
        // Refresh anything expiring within the next 14 days (well before it lapses).
        $cutoff = now()->addDays(14);

        $integrations = Integration::where('disabled', false)
            ->whereNotNull('token_expiration')
            ->where('token_expiration', '<=', $cutoff)
            ->get();

        $refreshed = 0;
        $failed    = 0;

        foreach ($integrations as $integration) {
            try {
                // refreshToken() no-ops if the provider has no refresh token,
                // and persists the new token internally when it does.
                $manager->forIntegration($integration)->refreshToken($integration);
                $refreshed++;
            } catch (\Throwable $e) {
                $failed++;
                Log::warning('Integration token refresh failed', [
                    'integration' => $integration->id,
                    'identifier'  => $integration->identifier,
                    'error'       => $e->getMessage(),
                ]);
            }
        }

        Log::info('RefreshIntegrationTokensJob complete', [
            'checked'   => $integrations->count(),
            'refreshed' => $refreshed,
            'failed'    => $failed,
        ]);
    }
}
