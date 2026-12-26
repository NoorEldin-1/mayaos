<?php

namespace App\Integrations\Providers\Insights;

use App\Integrations\Providers\InstagramIntegration;
use App\Models\Integration;

/**
 * Instagram PAGE INSIGHTS — a read-only analytics connection.
 *
 * Extends the publishing provider rather than copying it: the OAuth exchange
 * and every insight query are identical, so only the identity differs. That
 * keeps a single implementation of fetchPageInsights() per platform.
 *
 * It is a SEPARATE connection so analytics can be granted, revoked and
 * reconnected independently of publishing, and so the Integrations page can
 * present the two roles as distinct cards.
 */
class InstagramPageInsightsIntegration extends InstagramIntegration
{
    public function identifier(): string
    {
        return 'instagram_page_insights';
    }

    public function name(): string
    {
        return 'Instagram Page Insights';
    }

    /** History and UI labels follow the platform, not the connection type. */
    public function insightsPlatform(): string
    {
        return 'instagram';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/instagram_page_insights';
    }

    /** Page Insights' own configuration (no publishing/messaging), else the shared one. */
    protected function unifiedConfigId(): ?string
    {
        $id = config('services.instagram.page_insights_config_id') ?: config('services.instagram.config_id');

        return filled($id) ? (string) $id : null;
    }

    /**
     * Unified Login test (system-user configuration): always offer the
     * Instagram login option. Set INSTAGRAM_PAGE_INSIGHTS_PROMPT_LOGIN=false to drop.
     */
    protected function unifiedDialogExtras(): array
    {
        return config('services.instagram.page_insights_prompt_login') ? ['prompt' => 'login'] : [];
    }

    /** Read-only permissions, used only when no configuration ID is set. */
    protected function unifiedScopes(): string
    {
        return 'instagram_basic,instagram_manage_insights,pages_show_list,pages_read_engagement,business_management';
    }

    /** Analytics-only — publishing stays on the Instagram connection. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException(
            'Instagram Page Insights is a read-only analytics connection. '
            .'Use the Instagram connection to publish.'
        );
    }
}
