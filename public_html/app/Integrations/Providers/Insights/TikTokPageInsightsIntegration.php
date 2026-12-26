<?php

namespace App\Integrations\Providers\Insights;

use App\Integrations\Providers\TikTokIntegration;
use App\Models\Integration;

/**
 * TikTok PAGE INSIGHTS — a dedicated, read-only Display API connection.
 *
 * It uses its own OAuth client while sandbox testing, so analytics testing
 * cannot affect the production client or its publishing tokens. The neutral
 * callback path is required by TikTok's redirect-URI rules.
 */
class TikTokPageInsightsIntegration extends TikTokIntegration
{
    public function identifier(): string
    {
        return 'tiktok_page_insights';
    }

    public function name(): string
    {
        return 'TikTok Page Insights';
    }

    public function insightsPlatform(): string
    {
        return 'tiktok';
    }

    public function supportsPageInsights(): bool
    {
        return true;
    }

    public function pageInsightsRequirement(): ?string
    {
        return null;
    }

    protected function clientId(): ?string
    {
        return config('services.tiktok_page_insights.client_id');
    }

    protected function clientSecret(): ?string
    {
        return config('services.tiktok_page_insights.client_secret');
    }

    protected function oauthScopes(): string
    {
        // video.list only once TikTok has approved it for this app.
        return 'user.info.basic,user.info.profile,user.info.stats'
            .($this->videoListEnabled() ? ',video.list' : '');
    }

    protected function videoListEnabled(): bool
    {
        return (bool) config('services.tiktok_page_insights.video_list', false);
    }

    protected function oauthStateKey(): string
    {
        return 'tiktok_page_insights_csrf_state';
    }

    protected function callbackUrl(): string
    {
        return config('app.url').'/integrations/callback/analytics';
    }

    protected function userInfoFields(): string
    {
        return 'open_id,union_id,avatar_url,display_name,username,bio_description,profile_deep_link,is_verified,follower_count,following_count,likes_count,video_count';
    }

    /** Analytics-only — publishing stays on the TikTok social connection. */
    public function publish(Integration $integration, array $postData): array
    {
        throw new \RuntimeException(
            'TikTok Page Insights is a read-only analytics connection. Use the TikTok connection to publish.'
        );
    }
}
