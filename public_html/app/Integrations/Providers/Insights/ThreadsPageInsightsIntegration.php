<?php

namespace App\Integrations\Providers\Insights;

use App\Integrations\Providers\ThreadsIntegration;
use App\Models\Integration;

/**
 * Threads PAGE INSIGHTS — a read-only analytics connection.
 *
 * Extends the publishing provider rather than copying it: the OAuth exchange
 * and every insight query are identical, so only the identity differs. That
 * keeps a single implementation of fetchPageInsights() per platform.
 *
 * It is a SEPARATE connection so analytics can be granted, revoked and
 * reconnected independently of publishing, and so the Integrations page can
 * present the two roles as distinct cards.
 */
class ThreadsPageInsightsIntegration extends ThreadsIntegration
{
    public function identifier(): string
    {
        return 'threads_page_insights';
    }

    public function name(): string
    {
        return 'Threads Page Insights';
    }

    /** History and UI labels follow the platform, not the connection type. */
    public function insightsPlatform(): string
    {
        return 'threads';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/threads_page_insights';
    }

    /** Analytics-only — publishing stays on the Threads connection. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException(
            'Threads Page Insights is a read-only analytics connection. '
            .'Use the Threads connection to publish.'
        );
    }
}
