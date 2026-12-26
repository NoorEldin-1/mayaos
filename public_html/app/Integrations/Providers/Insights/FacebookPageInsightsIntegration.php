<?php

namespace App\Integrations\Providers\Insights;

use App\Integrations\Providers\FacebookIntegration;
use App\Models\Integration;

/**
 * Facebook PAGE INSIGHTS — a read-only analytics connection.
 *
 * Extends the publishing provider rather than copying it: the OAuth exchange
 * and every insight query are identical, so only the identity differs. That
 * keeps a single implementation of fetchPageInsights() per platform.
 *
 * It is a SEPARATE connection so analytics can be granted, revoked and
 * reconnected independently of publishing, and so the Integrations page can
 * present the two roles as distinct cards.
 */
class FacebookPageInsightsIntegration extends FacebookIntegration
{
    public function identifier(): string
    {
        return 'facebook_page_insights';
    }

    public function name(): string
    {
        return 'Facebook Page Insights';
    }

    /** History and UI labels follow the platform, not the connection type. */
    public function insightsPlatform(): string
    {
        return 'facebook';
    }

    /**
     * Read-only scopes. pages_manage_posts is deliberately absent: this
     * connection never publishes, and Meta permissions are additive per
     * app+user — requesting fewer here does not revoke what the posting
     * connection already holds.
     */
    protected function oauthScopes(): string
    {
        return 'pages_read_engagement,pages_show_list,read_insights';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/facebook_page_insights';
    }

    protected function clientId(): ?string
    {
        return config('services.facebook_page_insights.client_id');
    }

    protected function clientSecret(): ?string
    {
        return config('services.facebook_page_insights.client_secret');
    }

    protected function graphVersionConfig(): string
    {
        return config('services.facebook_page_insights.graph_version', 'v22.0');
    }

    /** Read-only Login for Business configuration — never the posting one. */
    protected function loginConfigId(): ?string
    {
        return config('services.facebook_page_insights.config_id');
    }

    /** Analytics-only — publishing stays on the Facebook connection. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException(
            'Facebook Page Insights is a read-only analytics connection. '
            .'Use the Facebook connection to publish.'
        );
    }
}
