<?php

namespace App\Providers;

use App\Integrations\IntegrationManager;
use App\Integrations\Providers\BlueskyIntegration;
use App\Integrations\Providers\FacebookIntegration;
use App\Integrations\Providers\InstagramIntegration;
use App\Integrations\Providers\LinkedInIntegration;
use App\Integrations\Providers\LinkedInAdsIntegration;
use App\Integrations\Providers\Insights\FacebookPageInsightsIntegration;
use App\Integrations\Providers\Insights\InstagramPageInsightsIntegration;
use App\Integrations\Providers\Insights\ThreadsPageInsightsIntegration;
use App\Integrations\Providers\Insights\TikTokPageInsightsIntegration;
use App\Integrations\Providers\Insights\YouTubePageInsightsIntegration;
use App\Integrations\Providers\LinkedInPageIntegration;
use App\Integrations\Providers\GoogleAdsIntegration;
use App\Integrations\Providers\MetaAdsIntegration;
use App\Integrations\Providers\MessengerIntegration;
use App\Integrations\Providers\InstagramDmIntegration;
use App\Integrations\Providers\WhatsAppIntegration;
use App\Integrations\Providers\TikTokAdsIntegration;
use App\Integrations\Providers\PinterestIntegration;
use App\Integrations\Providers\RedditIntegration;
use App\Integrations\Providers\ThreadsIntegration;
use App\Integrations\Providers\TikTokIntegration;
use App\Integrations\Providers\TwitterIntegration;
use App\Integrations\Providers\YouTubeIntegration;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(IntegrationManager::class, function () {
            $manager = new IntegrationManager();

            $manager->register('twitter',   TwitterIntegration::class);
            $manager->register('facebook',  FacebookIntegration::class);
            $manager->register('instagram', InstagramIntegration::class);
            $manager->register('linkedin',  LinkedInIntegration::class);
            $manager->register('youtube',   YouTubeIntegration::class);
            $manager->register('tiktok',    TikTokIntegration::class);
            $manager->register('pinterest', PinterestIntegration::class);
            $manager->register('reddit',    RedditIntegration::class);
            $manager->register('threads',   ThreadsIntegration::class);
            $manager->register('bluesky',   BlueskyIntegration::class);

            // Paid-ads connections (Marketing APIs). Registered so the generic
            // connect/callback OAuth routes resolve them, but excluded from the
            // organic provider/integration lists (composer never offers them).
            $manager->register('meta_ads',     MetaAdsIntegration::class);
            $manager->register('tiktok_ads',   TikTokAdsIntegration::class);
            $manager->register('linkedin_ads', LinkedInAdsIntegration::class);
            $manager->register('google_ads',   GoogleAdsIntegration::class);
            $manager->register('twitter_ads',  \App\Integrations\Providers\TwitterAdsIntegration::class);

            // Messaging inbox connections (Omnichannel). Standalone connections,
            // separate from the organic facebook/instagram providers. Registered
            // for the connect/callback OAuth routes but excluded from the organic
            // provider/integration lists (composer never offers them).
            $manager->register('messenger',    MessengerIntegration::class);
            $manager->register('instagram_dm', InstagramDmIntegration::class);
            $manager->register('whatsapp',     WhatsAppIntegration::class);

            // Analytics-only connections. Read-only, never publish, and kept
            // separate from the publishing connection for each platform.
            $manager->register('facebook_page_insights',  FacebookPageInsightsIntegration::class);
            $manager->register('instagram_page_insights', InstagramPageInsightsIntegration::class);
            $manager->register('threads_page_insights',   ThreadsPageInsightsIntegration::class);
            $manager->register('youtube_page_insights',   YouTubePageInsightsIntegration::class);
            $manager->register('linkedin_page_insights',  LinkedInPageIntegration::class);
            $manager->register('tiktok_page_insights',    TikTokPageInsightsIntegration::class);
            $manager->register('twitter_page_insights',   \App\Integrations\Providers\Insights\TwitterPageInsightsIntegration::class);

            return $manager;
        });
    }

    public function boot(): void
    {
        RateLimiter::for('api', function (Request $request) {
            return Limit::perMinute(60)->by($request->user()?->id ?: $request->ip());
        });

        RateLimiter::for('login', function (Request $request) {
            return Limit::perMinute(5)->by(strtolower((string) $request->input('email')) . '|' . $request->ip());
        });

        RateLimiter::for('ai', function (Request $request) {
            // AI endpoints are expensive — tighter per-user limit.
            return Limit::perMinute(20)->by($request->user()?->id ?: $request->ip());
        });
    }
}
