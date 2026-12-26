<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Mailgun, Postmark, AWS and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

    'google' => [
        'client_id' => env('GOOGLE_CLIENT_ID'),
        'client_secret' => env('GOOGLE_CLIENT_SECRET'),
        'redirect' => env('APP_URL').'/api/auth/social/google/callback',
    ],

    'youtube' => [
        // YouTube uses Google OAuth. Default to the shared Google app credentials
        // so a single Google Cloud OAuth client serves both Google login and
        // YouTube uploads; override with YOUTUBE_* only for a dedicated app.
        'client_id' => env('YOUTUBE_CLIENT_ID', env('GOOGLE_CLIENT_ID')),
        'client_secret' => env('YOUTUBE_CLIENT_SECRET', env('GOOGLE_CLIENT_SECRET')),
    ],

    // Google Search Console site-verification token (the value from the
    // <meta name="google-site-verification" content="..."> tag). Rendered in
    // the page <head> so Google can confirm domain ownership for OAuth review.
    'google_site_verification' => env('GOOGLE_SITE_VERIFICATION'),

    'github' => [
        'client_id' => env('GITHUB_CLIENT_ID'),
        'client_secret' => env('GITHUB_CLIENT_SECRET'),
        'redirect' => env('APP_URL').'/api/auth/social/github/callback',
    ],

    'twitter' => [
        // Sign in with X uses OAuth 2.0: these are the app's OAuth 2.0 Client ID
        // and Secret, which the OAuth 1.0a driver (Socialite's default) rejects.
        'oauth' => 2,
        'client_id' => env('TWITTER_CLIENT_ID'),
        'client_secret' => env('TWITTER_CLIENT_SECRET'),
        'redirect' => env('APP_URL').'/api/auth/social/twitter/callback',
    ],

    'facebook' => [
        'client_id' => env('FACEBOOK_APP_ID'),
        'client_secret' => env('FACEBOOK_APP_SECRET'),
        'redirect' => env('APP_URL').'/api/auth/social/facebook/callback',
        // Keep the Graph API version configurable so Meta upgrades do not
        // require changes throughout the provider implementation.
        'graph_version' => env('META_GRAPH_VERSION', 'v22.0'),
        // Facebook Login for Business configuration ID. Apps that only offer
        // Login for Business reject the `scope` parameter, so when this is set
        // the dialog is opened with config_id instead.
        'config_id' => env('FACEBOOK_LOGIN_CONFIG_ID'),
    ],

    'facebook_page_insights' => [
        // Read-only Facebook Page Insights connection. Defaults to the shared
        // Facebook app so existing installs keep working, but production can
        // point analytics at its own Meta app with FACEBOOK_PAGE_INSIGHTS_*.
        'client_id' => env('FACEBOOK_PAGE_INSIGHTS_APP_ID', env('FACEBOOK_APP_ID')),
        'client_secret' => env('FACEBOOK_PAGE_INSIGHTS_APP_SECRET', env('FACEBOOK_APP_SECRET')),
        'graph_version' => env('FACEBOOK_PAGE_INSIGHTS_GRAPH_VERSION', env('META_GRAPH_VERSION', 'v22.0')),
        'config_id' => env('FACEBOOK_PAGE_INSIGHTS_CONFIG_ID'),
    ],

    // Meta accounts or Pages (ids, comma-separated) never offered in the
    // "choose accounts to add" window after a system-user login.
    'meta_hidden_accounts' => array_values(array_filter(array_map('trim', explode(',', (string) env('META_HIDDEN_ACCOUNTS', ''))))),

    'instagram' => [
        // Instagram Business publishing uses Facebook OAuth credentials by default.
        // Override only if you have a separate Meta app dedicated to Instagram.
        'client_id' => env('INSTAGRAM_APP_ID', env('FACEBOOK_APP_ID')),
        'client_secret' => env('INSTAGRAM_APP_SECRET', env('FACEBOOK_APP_SECRET')),
        // Meta apps created since 2026 can't use Instagram Login; they connect
        // Instagram through Facebook Login for Business ("Unified login") with
        // this configuration ID. When set, the Instagram connections use the
        // Facebook dialog and graph.facebook.com instead of graph.instagram.com.
        'config_id' => env('INSTAGRAM_CONFIG_ID'),
        // Instagram Page Insights' own configuration (read-only permissions).
        // Empty → the shared INSTAGRAM_CONFIG_ID above.
        'page_insights_config_id' => env('INSTAGRAM_PAGE_INSIGHTS_CONFIG_ID'),
        // Unified Login test: always show the Instagram + Facebook login options.
        'page_insights_prompt_login' => (bool) env('INSTAGRAM_PAGE_INSIGHTS_PROMPT_LOGIN', false),
        // Same for the Instagram posting card (Unified Login, system-user token).
        'prompt_login' => (bool) env('INSTAGRAM_PROMPT_LOGIN', false),
        'graph_version' => env('META_GRAPH_VERSION', 'v22.0'),
    ],

    'meta_ads' => [
        // Paid-ads (Marketing API) connection. Reuses the Facebook app credentials
        // by default — the same Meta app powers organic posting and the Marketing
        // API use case. Override with META_ADS_* only if you split them into a
        // dedicated ads app later. This is a SEPARATE OAuth connection scoped to
        // only ads_management, ads_read, business_management.
        'client_id' => env('META_ADS_APP_ID', env('FACEBOOK_APP_ID')),
        'client_secret' => env('META_ADS_APP_SECRET', env('FACEBOOK_APP_SECRET')),
        'graph_version' => env('META_GRAPH_VERSION', 'v22.0'),
        'config_id' => env('META_ADS_CONFIG_ID'),
    ],

    'linkedin' => [
        'client_id' => env('LINKEDIN_CLIENT_ID'),
        'client_secret' => env('LINKEDIN_CLIENT_SECRET'),
        'redirect' => env('APP_URL').'/api/auth/social/linkedin/callback',
    ],

    'tiktok' => [
        'client_id' => env('TIKTOK_CLIENT_KEY'),
        'client_secret' => env('TIKTOK_CLIENT_SECRET'),
        'redirect' => env('APP_URL').'/api/auth/social/tiktok/callback',
        // Sandbox / unaudited apps may only post privately. Set to
        // PUBLIC_TO_EVERYONE once the app passes TikTok review.
        'privacy_level' => env('TIKTOK_PRIVACY_LEVEL', 'SELF_ONLY'),
    ],

    // Read-only TikTok Display API connection. Kept separate from the posting
    // client so sandbox analytics testing never invalidates live post tokens.
    'tiktok_page_insights' => [
        'client_id' => env('TIKTOK_PAGE_INSIGHTS_CLIENT_KEY'),
        'client_secret' => env('TIKTOK_PAGE_INSIGHTS_CLIENT_SECRET'),
        // Per-video metrics (views, comments, shares, top videos) need the
        // video.list scope. Turn on only after TikTok approves it for the app.
        'video_list' => env('TIKTOK_INSIGHTS_VIDEO_LIST', false),
    ],

    'linkedin_ads' => [
        // Paid-ads (LinkedIn Marketing API) connection. Reuses the LinkedIn app
        // credentials by default — the same app powers organic posting and the
        // Advertising API use case (the app must have the "Advertising API" product
        // enabled). Override with LINKEDIN_ADS_* only for a dedicated ads app.
        // This is a SEPARATE OAuth connection scoped to only r_ads, rw_ads,
        // r_ads_reporting.
        'client_id' => env('LINKEDIN_ADS_CLIENT_ID', env('LINKEDIN_CLIENT_ID')),
        'client_secret' => env('LINKEDIN_ADS_CLIENT_SECRET', env('LINKEDIN_CLIENT_SECRET')),
        // Versioned REST API month (LinkedIn-Version header). Kept configurable so
        // LinkedIn's monthly version sunsets don't require code changes.
        'api_version' => env('LINKEDIN_ADS_API_VERSION', '202606'),
    ],

    'linkedin_page' => [
        // LinkedIn PAGE INSIGHTS connection — a SEPARATE LinkedIn app from the
        // organic/ads one, because the Community Management API product is granted
        // per app. Organic posting keeps using LINKEDIN_CLIENT_ID; this block must
        // point at the app that carries Community Management API, hence no
        // fallback: an unset value should fail loudly rather than silently
        // authorize against an app without the product.
        'client_id' => env('LINKEDIN_PAGE_CLIENT_ID'),
        'client_secret' => env('LINKEDIN_PAGE_CLIENT_SECRET'),
        'api_version' => env('LINKEDIN_PAGE_API_VERSION', '202606'),
    ],

    // X PAGE INSIGHTS and X ADS each use their OWN X developer app. X keeps a
    // single live OAuth 2.0 grant per (app, X user): if these shared the posting
    // app (TWITTER_CLIENT_ID), connecting the same X account for insights or ads
    // would revoke the posting connection's tokens. No fallback on purpose.
    'twitter_page_insights' => [
        'client_id'     => env('TWITTER_PAGE_INSIGHTS_CLIENT_ID'),
        'client_secret' => env('TWITTER_PAGE_INSIGHTS_CLIENT_SECRET'),
        // Own posts read per refresh (X bills reads per post returned).
        'max_posts'     => (int) env('TWITTER_PAGE_INSIGHTS_MAX_POSTS', 100),
    ],

    'twitter_ads' => [
        'client_id'     => env('TWITTER_ADS_CLIENT_ID'),
        'client_secret' => env('TWITTER_ADS_CLIENT_SECRET'),
        'api_version'   => env('TWITTER_ADS_API_VERSION', '12'),
    ],

    'tiktok_ads' => [
        // Paid-ads (TikTok Marketing API) connection. This is a SEPARATE app from
        // the organic 'tiktok' block above: organic posting lives on the TikTok for
        // Developers platform (open.tiktokapis.com, Login Kit / Content Posting API),
        // while ads live on the TikTok for Business Marketing API
        // (business-api.tiktok.com). Different portal, different app, different
        // credentials — they cannot be shared.
        'app_id' => env('TIKTOK_ADS_APP_ID'),
        'secret' => env('TIKTOK_ADS_SECRET'),
        // Marketing API version. Kept configurable so TikTok upgrades do not
        // require changes throughout the provider implementation.
        'api_version' => env('TIKTOK_ADS_API_VERSION', 'v1.3'),
    ],

    'google_ads' => [
        // Reuses the shared Google OAuth client by default — same Cloud project/client
        // as organic YouTube uploads and Google login.
        'client_id' => env('GOOGLE_ADS_CLIENT_ID', env('GOOGLE_CLIENT_ID')),
        'client_secret' => env('GOOGLE_ADS_CLIENT_SECRET', env('GOOGLE_CLIENT_SECRET')),
        // App-level token from the platform's own MCC (API Center) — same for all users.
        'developer_token' => env('GOOGLE_ADS_DEVELOPER_TOKEN'),
        // The platform's MCC customer id, sent as the login-customer-id header when
        // acting through the manager hierarchy. Digits only, no dashes.
        'login_customer_id' => env('GOOGLE_ADS_LOGIN_CUSTOMER_ID'),
        'api_version' => env('GOOGLE_ADS_API_VERSION', 'v24'),
    ],

    'reddit' => [
        'client_id' => env('REDDIT_CLIENT_ID'),
        'client_secret' => env('REDDIT_CLIENT_SECRET'),
    ],

    'pinterest' => [
        'client_id' => env('PINTEREST_APP_ID'),
        'client_secret' => env('PINTEREST_APP_SECRET'),
    ],

    'threads' => [
        'client_id' => env('THREADS_APP_ID'),
        'client_secret' => env('THREADS_APP_SECRET'),
    ],

    // ------------------------------------------------------------------
    // Messaging / Omnichannel inbox connections (WhatsApp, Messenger,
    // Instagram DMs). These are SEPARATE, standalone connections from the
    // organic `facebook`/`instagram` publishing providers — each requests
    // only messaging scopes and stores its own token. All reuse the same
    // Meta app credentials (FACEBOOK_APP_*) by default.
    // ------------------------------------------------------------------

    // Shared settings for the single Meta webhook endpoint (/webhooks/meta)
    // used by all three messaging channels.
    'meta_messaging' => [
        // App secret used to validate the X-Hub-Signature-256 header on
        // every inbound webhook. Falls back to the Facebook app secret.
        'app_secret'    => env('META_MESSAGING_APP_SECRET', env('FACEBOOK_APP_SECRET')),
        // Instagram Login is a distinct app identity with its own secret, so its
        // webhooks are signed differently from the Facebook app's. Accept any of
        // the configured secrets rather than rejecting a legitimate delivery.
        'app_secrets'   => array_values(array_unique(array_filter([
            env('META_MESSAGING_APP_SECRET'),
            env('FACEBOOK_APP_SECRET'),
            env('INSTAGRAM_APP_SECRET'),
            env('INSTAGRAM_DM_APP_SECRET'),
            env('WHATSAPP_APP_SECRET'),
        ]))),
        // The token Meta echoes back during webhook verification (GET). You
        // choose this string and paste the same value into each use case's
        // webhook config in the Meta app dashboard.
        'verify_token'  => env('META_WEBHOOK_VERIFY_TOKEN'),
        'graph_version' => env('META_GRAPH_VERSION', 'v22.0'),
    ],

    'messenger' => [
        'client_id'     => env('MESSENGER_APP_ID', env('FACEBOOK_APP_ID')),
        'client_secret' => env('MESSENGER_APP_SECRET', env('FACEBOOK_APP_SECRET')),
        'graph_version' => env('META_GRAPH_VERSION', 'v22.0'),
        'config_id' => env('MESSENGER_CONFIG_ID'),
    ],

    'instagram_dm' => [
        // Instagram Login (instagram.com/oauth/authorize) authenticates against the
        // INSTAGRAM app id — passing the Facebook app id fails with
        // "Invalid platform app". Inherit the same credentials the organic
        // Instagram connection already uses before falling back to Facebook's.
        'client_id'     => env('INSTAGRAM_DM_APP_ID', env('INSTAGRAM_APP_ID', env('FACEBOOK_APP_ID'))),
        'client_secret' => env('INSTAGRAM_DM_APP_SECRET', env('INSTAGRAM_APP_SECRET', env('FACEBOOK_APP_SECRET'))),
        // Its own Facebook Login for Business configuration (messaging permissions
        // only). Empty → the shared INSTAGRAM_CONFIG_ID.
        'config_id'     => env('INSTAGRAM_DM_CONFIG_ID'),
        'prompt_login'  => (bool) env('INSTAGRAM_DM_PROMPT_LOGIN', false),
        'graph_version' => env('META_GRAPH_VERSION', 'v22.0'),
    ],

    'whatsapp' => [
        'client_id'     => env('WHATSAPP_APP_ID', env('FACEBOOK_APP_ID')),
        'client_secret' => env('WHATSAPP_APP_SECRET', env('FACEBOOK_APP_SECRET')),
        // Meta-hosted Embedded Signup configuration id (option B). The
        // "Connect WhatsApp" button sends the customer to Meta's hosted
        // onboarding page built from this config.
        'config_id'     => env('WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID'),
        'graph_version' => env('META_GRAPH_VERSION', 'v22.0'),
    ],

    'stripe' => [
        'key' => env('STRIPE_KEY'),
        'secret' => env('STRIPE_SECRET'),
        'webhook_secret' => env('STRIPE_WEBHOOK_SECRET'),
    ],

    'paymob' => [
        'secret_key' => env('PAYMOB_SECRET_KEY'),
        'public_key' => env('PAYMOB_PUBLIC_KEY'),
        'hmac_secret' => env('PAYMOB_HMAC_SECRET'),
        // Comma-separated Paymob integration IDs (e.g. card, wallet) for payment_methods.
        'integration_ids' => array_values(array_filter(array_map(
            'trim',
            explode(',', (string) env('PAYMOB_INTEGRATION_IDS', ''))
        ))),
        'currency' => env('PAYMOB_CURRENCY', 'EGP'),
        'base_url' => env('PAYMOB_BASE_URL', 'https://accept.paymob.com'),
    ],

];
