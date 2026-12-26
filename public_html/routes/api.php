<?php

use App\Http\Controllers\Api\AdminController;
use App\Http\Controllers\Api\AiController;
use App\Http\Controllers\Api\AnalyticsController;
use App\Http\Controllers\Api\ApiTokenController;
use App\Http\Controllers\Api\AdsController;
use App\Http\Controllers\Api\AdsManagerController;
use App\Http\Controllers\Api\BillingController;
use App\Http\Controllers\Api\GoogleAdsManagerController;
use App\Http\Controllers\Api\IntegrationController;
use App\Http\Controllers\Api\LinkedInAdsManagerController;
use App\Http\Controllers\Api\MediaController;
use App\Http\Controllers\Api\NotificationController;
use App\Http\Controllers\Api\PageInsightsController;
use App\Http\Controllers\Api\PostController;
use App\Http\Controllers\Api\ProfileController;
use App\Http\Controllers\Api\SettingsController;
use App\Http\Controllers\Api\StrategyController;
use App\Http\Controllers\Api\TeamController;
use App\Http\Controllers\Api\TikTokAdsManagerController;
use App\Http\Controllers\Api\TwitterAdsManagerController;
use App\Http\Controllers\Api\WebhookController;
use App\Http\Controllers\Auth\AuthController;
use App\Http\Controllers\Auth\SocialAuthController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Public Auth Routes
|--------------------------------------------------------------------------
*/
Route::prefix('auth')->group(function () {
    Route::post('register', [AuthController::class, 'register']);
    Route::post('login', [AuthController::class, 'login']);

    // Socialite needs the session (OAuth state + Auth::login), which the
    // stateless api group doesn't provide — run these under 'web'.
    Route::get('social/{provider}', [SocialAuthController::class, 'redirect'])
        ->middleware('web');
    Route::get('social/{provider}/callback', [SocialAuthController::class, 'callback'])
        ->middleware('web');
});

/*
|--------------------------------------------------------------------------
| Authenticated but no org context required (e.g. accepting an invitation
| from an organization the user isn't yet a member of).
|--------------------------------------------------------------------------
*/
Route::middleware('auth:sanctum')->group(function () {
    // Show invitation details — used by the accept page before login.
    Route::get('invitations/{token}', [TeamController::class, 'show']);
    Route::post('invitations/{token}/accept', [TeamController::class, 'accept']);
});

/*
|--------------------------------------------------------------------------
| Public invitation lookup (used by accept page when not yet signed in)
|--------------------------------------------------------------------------
*/
Route::get('public/invitations/{token}', [TeamController::class, 'show']);

/*
|--------------------------------------------------------------------------
| Protected Routes (Sanctum token auth)
|--------------------------------------------------------------------------
*/
Route::middleware(['auth:sanctum', 'org'])->group(function () {
    Route::get('auth/me', [AuthController::class, 'me']);
    Route::post('auth/logout', [AuthController::class, 'logout']);

    // Posts
    Route::apiResource('posts', PostController::class);

    // Paid ads (Meta Marketing API)
    Route::prefix('ads')->group(function () {
        Route::get('status', [AdsController::class, 'status']);
        Route::get('last-form', [AdsController::class, 'lastForm']);
        Route::get('instagram-accounts', [AdsController::class, 'instagramAccounts']);
        Route::get('geo-search', [AdsController::class, 'geoSearch']);
        Route::post('select-account', [AdsController::class, 'selectAccount']);
        Route::post('disconnect', [AdsController::class, 'disconnect']);

        Route::get('campaigns', [AdsController::class, 'index']);
        Route::post('campaigns', [AdsController::class, 'store']);
        Route::get('campaigns/{id}', [AdsController::class, 'show']);
        Route::delete('campaigns/{id}', [AdsController::class, 'destroy']);
        Route::post('campaigns/{id}/launch', [AdsController::class, 'launch']);
        Route::post('campaigns/{id}/pause', [AdsController::class, 'pause']);
        Route::get('campaigns/{id}/insights', [AdsController::class, 'insights']);
    });

    // TikTok Ads Manager tab (deep-links + mirror of the advertiser account on TikTok).
    // Unlike Meta there is no separate in-app campaign-builder page for TikTok, so this
    // is the whole TikTok paid-ads surface — connection, mirror, AI drafting, create.
    Route::prefix('tiktok-ads-manager')->group(function () {
        Route::get('status', [TikTokAdsManagerController::class, 'status']);
        Route::post('select-account', [TikTokAdsManagerController::class, 'selectAccount']);
        Route::post('disconnect', [TikTokAdsManagerController::class, 'disconnect']);

        Route::get('campaigns', [TikTokAdsManagerController::class, 'campaigns']);
        Route::post('campaigns', [TikTokAdsManagerController::class, 'createCampaign']);
        Route::post('campaigns/{campaignId}/status', [TikTokAdsManagerController::class, 'setStatus']);
        Route::get('campaigns/{campaignId}/insights', [TikTokAdsManagerController::class, 'insights']);
        Route::delete('campaigns/{campaignId}', [TikTokAdsManagerController::class, 'destroy']);

        Route::post('ai-draft', [TikTokAdsManagerController::class, 'aiDraft']);
        Route::get('identities', [TikTokAdsManagerController::class, 'identities']);
    });

    // LinkedIn Ads Manager tab — same shape as the TikTok one: connection, mirror,
    // AI drafting, create. The creative is attached in LinkedIn Campaign Manager.
    Route::prefix('linkedin-ads-manager')->group(function () {
        Route::get('status', [LinkedInAdsManagerController::class, 'status']);
        Route::post('select-account', [LinkedInAdsManagerController::class, 'selectAccount']);
        Route::post('disconnect', [LinkedInAdsManagerController::class, 'disconnect']);

        Route::get('campaigns', [LinkedInAdsManagerController::class, 'campaigns']);
        Route::post('campaigns', [LinkedInAdsManagerController::class, 'createCampaign']);
        Route::post('campaigns/{campaignId}/status', [LinkedInAdsManagerController::class, 'setStatus']);
        Route::get('campaigns/{campaignId}/insights', [LinkedInAdsManagerController::class, 'insights']);
        Route::delete('campaigns/{campaignId}', [LinkedInAdsManagerController::class, 'destroy']);

        Route::post('ai-draft', [LinkedInAdsManagerController::class, 'aiDraft']);
    });

    // X (Twitter) Ads Manager tab — same shape as the LinkedIn one: connection, mirror,
    // AI drafting, create (campaign → line item → targeting → promoted post), plus the
    // lookups the create form needs.
    Route::prefix('twitter-ads-manager')->group(function () {
        Route::get('status', [TwitterAdsManagerController::class, 'status']);
        Route::post('select-account', [TwitterAdsManagerController::class, 'selectAccount']);
        Route::post('disconnect', [TwitterAdsManagerController::class, 'disconnect']);

        Route::get('campaigns', [TwitterAdsManagerController::class, 'campaigns']);
        Route::post('campaigns', [TwitterAdsManagerController::class, 'createCampaign']);
        Route::post('campaigns/{campaignId}/status', [TwitterAdsManagerController::class, 'setStatus']);
        Route::get('campaigns/{campaignId}/insights', [TwitterAdsManagerController::class, 'insights']);
        Route::delete('campaigns/{campaignId}', [TwitterAdsManagerController::class, 'destroy']);

        Route::post('ai-draft', [TwitterAdsManagerController::class, 'aiDraft']);
        Route::get('funding-instruments', [TwitterAdsManagerController::class, 'fundingInstruments']);
        Route::get('promotable-posts', [TwitterAdsManagerController::class, 'promotablePosts']);
        Route::get('locations', [TwitterAdsManagerController::class, 'locations']);
    });

    // Google Ads Manager tab (branded in-app as "YouTube Ads Manager") — same shape as
    // the TikTok/LinkedIn ones: connection, mirror, AI drafting, create. Scoped to VIDEO
    // campaigns promoting an existing YouTube video (no video upload).
    Route::prefix('google-ads-manager')->group(function () {
        Route::get('status', [GoogleAdsManagerController::class, 'status']);
        Route::post('select-account', [GoogleAdsManagerController::class, 'selectAccount']);
        Route::post('disconnect', [GoogleAdsManagerController::class, 'disconnect']);

        Route::get('campaigns', [GoogleAdsManagerController::class, 'campaigns']);
        Route::post('campaigns', [GoogleAdsManagerController::class, 'createCampaign']);
        Route::post('campaigns/{campaignId}/status', [GoogleAdsManagerController::class, 'setStatus']);
        Route::get('campaigns/{campaignId}/insights', [GoogleAdsManagerController::class, 'insights']);
        Route::delete('campaigns/{campaignId}', [GoogleAdsManagerController::class, 'destroy']);

        Route::post('ai-draft', [GoogleAdsManagerController::class, 'aiDraft']);
    });

    // Ads Manager tab (popup deep-links + read-only mirror of the ad account on Meta)
    Route::prefix('ads-manager')->group(function () {
        Route::get('campaigns', [AdsManagerController::class, 'campaigns']);
        Route::post('campaigns/{campaignId}/status', [AdsManagerController::class, 'setStatus']);
        Route::get('campaigns/{campaignId}/insights', [AdsManagerController::class, 'insights']);
        Route::post('ai-draft', [AdsManagerController::class, 'aiDraft']);
        Route::get('pages', [AdsManagerController::class, 'pages']);
        Route::delete('campaigns/{campaignId}', [AdsManagerController::class, 'destroy']);
    });

    // Integrations
    Route::get('integrations/providers', [IntegrationController::class, 'providers']);
    Route::post('integrations/connect/bluesky', [IntegrationController::class, 'blueskyConnect']);
    Route::get('integrations/whatsapp/signup-config', [IntegrationController::class, 'whatsappSignupConfig']);
    Route::post('integrations/whatsapp/finalize', [IntegrationController::class, 'whatsappFinalize']);
    // Unified login: accounts waiting for the user's choice (must stay above apiResource).
    Route::get('integrations/pending', [IntegrationController::class, 'pendingAccounts']);
    Route::post('integrations/pending', [IntegrationController::class, 'confirmPendingAccounts']);
    Route::delete('integrations/pending', [IntegrationController::class, 'discardPendingAccounts']);
    Route::get('integrations/connect/{identifier}', [IntegrationController::class, 'redirect']);
    Route::get('integrations/callback/{identifier}', [IntegrationController::class, 'callback']);
    Route::get('integrations/{id}/tiktok/creator-info', [IntegrationController::class, 'tiktokCreatorInfo']);
    Route::patch('integrations/{id}/disable', [IntegrationController::class, 'disable']);
    Route::patch('integrations/{id}/enable', [IntegrationController::class, 'enable']);
    Route::apiResource('integrations', IntegrationController::class)->except(['store', 'update']);

    // Omnichannel inbox (WhatsApp, Messenger, Instagram DMs)
    Route::prefix('inbox')->group(function () {
        Route::get('accounts', [\App\Http\Controllers\Api\ConversationController::class, 'accounts']);
        Route::get('state', [\App\Http\Controllers\Api\ConversationController::class, 'state']);
        Route::get('media/{id}/{index}', [\App\Http\Controllers\Api\ConversationController::class, 'media'])->whereUuid('id')->whereNumber('index');
        Route::get('conversations', [\App\Http\Controllers\Api\ConversationController::class, 'index']);
        Route::post('compose', [\App\Http\Controllers\Api\ConversationController::class, 'compose']);
        Route::get('conversations/{id}/messages', [\App\Http\Controllers\Api\ConversationController::class, 'messages'])->whereUuid('id');
        Route::post('conversations/{id}/messages', [\App\Http\Controllers\Api\ConversationController::class, 'send'])->whereUuid('id');
        Route::get('whatsapp/templates', [\App\Http\Controllers\Api\WhatsAppTemplateController::class, 'index']);
        Route::post('whatsapp/templates', [\App\Http\Controllers\Api\WhatsAppTemplateController::class, 'store']);
        Route::post('conversations/{id}/typing', [\App\Http\Controllers\Api\ConversationController::class, 'typing'])->whereUuid('id');
        Route::patch('conversations/{id}/labels', [\App\Http\Controllers\Api\ConversationController::class, 'updateLabels'])->whereUuid('id');
    });

    // Media
    Route::get('media', [MediaController::class, 'index']);
    Route::post('media/upload', [MediaController::class, 'upload']);
    Route::post('media/upload-url', [MediaController::class, 'uploadFromUrl']);
    Route::delete('media/{id}', [MediaController::class, 'destroy']);

    // AI
    Route::prefix('ai')->group(function () {
        Route::get('status', [AiController::class, 'status']);
        Route::post('generate-posts', [AiController::class, 'generatePosts']);
        Route::post('improve', [AiController::class, 'improvePost']);
        Route::post('generate-image', [AiController::class, 'generateImage']);
        Route::get('image-status/{id}', [AiController::class, 'imageStatus']);
        Route::post('extract-url', [AiController::class, 'extractFromUrl']);
        Route::get('stream', [AiController::class, 'stream']);
    });

    // Marketing Strategy agent
    Route::prefix('strategy')->group(function () {
        Route::get('/', [StrategyController::class, 'show']);
        Route::post('/', [StrategyController::class, 'save']);
        Route::post('plan', [StrategyController::class, 'plan']);
        Route::post('review', [StrategyController::class, 'review']);
        Route::get('insights', [StrategyController::class, 'insights']);
        Route::get('runs', [StrategyController::class, 'runs']);
        Route::get('runs/{id}', [StrategyController::class, 'runStatus']);
        Route::get('drafts', [StrategyController::class, 'drafts']);
        Route::post('posts/{id}/approve', [StrategyController::class, 'approve']);
        Route::post('posts/{id}/reject', [StrategyController::class, 'reject']);
    });

    // Analytics (M17)
    Route::prefix('analytics')->group(function () {
        Route::get('overview', [AnalyticsController::class, 'overview']);
        Route::get('channel/{id}', [AnalyticsController::class, 'channel']);
        Route::get('errors', [AnalyticsController::class, 'errors']);
    });

    // Page Insights (account/page-level, as opposed to the per-post metrics above)
    Route::prefix('page-insights')->group(function () {
        Route::get('accounts', [PageInsightsController::class, 'accounts']);
        Route::get('{integration}', [PageInsightsController::class, 'show']);
    });

    // Billing (M18) — admin-only since it affects the whole org.
    Route::prefix('billing')->group(function () {
        // Everyone in the org can SEE the current plan.
        Route::get('/', [BillingController::class, 'index']);

        // Mutations require ADMIN+.
        Route::middleware('org.member:ADMIN')->group(function () {
            Route::post('subscribe', [BillingController::class, 'subscribe']);
            Route::get('portal', [BillingController::class, 'portal']);
            Route::post('cancel', [BillingController::class, 'cancel']);
        });
    });

    // Webhooks (M19) — config changes require ADMIN+.
    Route::middleware('org.member:ADMIN')->group(function () {
        Route::apiResource('webhooks', WebhookController::class)->except(['show']);
        Route::post('webhooks/test', [WebhookController::class, 'test']);
    });

    // Profile
    Route::prefix('profile')->group(function () {
        Route::get('/', [ProfileController::class, 'show']);
        Route::put('/', [ProfileController::class, 'update']);
        Route::put('password', [ProfileController::class, 'updatePassword']);
        Route::put('picture', [ProfileController::class, 'updatePicture']);
        Route::delete('/', [ProfileController::class, 'destroy']);
    });

    // Notifications (M24)
    Route::prefix('notifications')->group(function () {
        Route::get('/', [NotificationController::class, 'index']);
        Route::post('{id}/read', [NotificationController::class, 'markRead'])->whereUuid('id');
        Route::post('read-all', [NotificationController::class, 'markAllRead']);
    });

    // API tokens (personal access tokens via Sanctum)
    Route::prefix('tokens')->group(function () {
        Route::get('/', [ApiTokenController::class, 'index']);
        Route::post('/', [ApiTokenController::class, 'store']);
        Route::delete('{id}', [ApiTokenController::class, 'destroy'])->whereNumber('id');
    });

    // Settings (M21)
    Route::prefix('settings')->group(function () {
        Route::get('/', [SettingsController::class, 'index']);
        Route::get('team', [SettingsController::class, 'team']);
        Route::get('notifications', [SettingsController::class, 'notificationPrefs']);
        Route::put('notifications', [SettingsController::class, 'updateNotificationPrefs']);

        // Org-wide name/shortlink updates require ADMIN+.
        Route::middleware('org.member:ADMIN')->group(function () {
            Route::post('/', [SettingsController::class, 'update']);
        });
    });

    // Team (org members + invitations). Mutations require ADMIN+ on the org.
    Route::prefix('team')->group(function () {
        Route::get('/', [TeamController::class, 'index']);

        Route::middleware('org.member:ADMIN')->group(function () {
            Route::post('invite', [TeamController::class, 'invite']);
            Route::delete('invitations/{id}', [TeamController::class, 'revoke'])->whereUuid('id');
            Route::patch('members/{userId}/role', [TeamController::class, 'changeRole'])->whereUuid('userId');
            Route::delete('members/{userId}', [TeamController::class, 'remove'])->whereUuid('userId');
        });
    });

    // Admin (super-admin only)
    Route::middleware('admin')->prefix('admin')->group(function () {
        Route::get('stats', [AdminController::class, 'stats']);
        Route::get('users', [AdminController::class, 'users']);
        Route::post('users/{id}/disable', [AdminController::class, 'disable']);
        Route::post('users/{id}/restore', [AdminController::class, 'restore']);
        Route::post('users/{id}/impersonate', [AdminController::class, 'impersonate']);
        Route::post('stop-impersonation', [AdminController::class, 'stopImpersonation']);
    });
});

/*
|--------------------------------------------------------------------------
| Public API v1
|--------------------------------------------------------------------------
| Stable surface for third-party integrations. Authenticated via Sanctum
| personal access tokens (created from Settings → API tokens). Sessioned SPA
| traffic continues to use the unprefixed /api/* routes above.
|
| Versioning rule: never make a breaking change inside /api/v1/*. Breaking
| changes ship as /api/v2/* with a deprecation notice on v1.
*/
Route::prefix('v1')->middleware(['auth:sanctum', 'org'])->group(function () {
    Route::get('me', [AuthController::class, 'me'])->middleware('ability:*,posts:read,integrations:read');

    Route::middleware('ability:*,posts:read')->group(function () {
        Route::get('posts', [PostController::class, 'index']);
        Route::get('posts/{post}', [PostController::class, 'show']);
    });

    Route::middleware('ability:*,posts:write')->group(function () {
        Route::post('posts', [PostController::class, 'store']);
        Route::put('posts/{post}', [PostController::class, 'update']);
        Route::delete('posts/{post}', [PostController::class, 'destroy']);
    });

    Route::middleware('ability:*,integrations:read')->group(function () {
        Route::get('integrations', [IntegrationController::class, 'index']);
        Route::get('integrations/{id}', [IntegrationController::class, 'show']);
    });

    Route::middleware('ability:*,media:read')->group(function () {
        Route::get('media', [MediaController::class, 'index']);
    });

    Route::middleware('ability:*,media:write')->group(function () {
        Route::post('media/upload', [MediaController::class, 'upload']);
        Route::post('media/upload-url', [MediaController::class, 'uploadFromUrl']);
    });

    Route::middleware('ability:*,analytics:read')->group(function () {
        Route::get('analytics/overview', [AnalyticsController::class, 'overview']);
        Route::get('analytics/channel/{id}', [AnalyticsController::class, 'channel']);
        Route::get('page-insights/accounts', [PageInsightsController::class, 'accounts']);
        Route::get('page-insights/{integration}', [PageInsightsController::class, 'show']);
    });

    Route::middleware('ability:*,notifications:read')->group(function () {
        Route::get('notifications', [NotificationController::class, 'index']);
    });
});
