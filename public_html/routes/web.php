<?php

use App\Http\Controllers\Api\IntegrationController;
use App\Http\Controllers\Auth\AuthController;
use App\Http\Controllers\Auth\EmailVerificationController;
use App\Http\Controllers\Auth\PasswordResetController;
use App\Http\Controllers\DataDeletionController;
use App\Http\Controllers\PaymobWebhookController;
use App\Http\Controllers\StripeWebhookController;
use Illuminate\Support\Facades\Route;
use Inertia\Inertia;

/*
|--------------------------------------------------------------------------
| Guest Routes (Login / Register)
|--------------------------------------------------------------------------
*/
// Public landing — accessible to everyone
Route::get('/', function () {
    if (auth()->check()) {
        return redirect('/dashboard');
    }
    return Inertia::render('Landing');
})->name('home');

Route::middleware('guest')->group(function () {
    Route::get('/login',    fn () => Inertia::render('Auth/Login'))->name('login');
    Route::get('/register', fn () => Inertia::render('Auth/Register'))->name('register');

    Route::post('/login',    [AuthController::class, 'login'])
        ->middleware('throttle:login');
    Route::post('/register', [AuthController::class, 'register'])
        ->middleware('throttle:login');
    Route::post('/register/otp', [AuthController::class, 'sendRegisterOtp'])
        ->middleware('throttle:login');

    // Password reset flow
    Route::get('/forgot-password',          fn () => Inertia::render('Auth/ForgotPassword'))->name('password.request');
    Route::post('/forgot-password',         [PasswordResetController::class, 'sendResetLink'])
        ->middleware('throttle:login')
        ->name('password.email');
    Route::get('/reset-password/{token}',   fn (string $token) => Inertia::render('Auth/ResetPassword', ['token' => $token]))
        ->name('password.reset');
    Route::post('/reset-password',          [PasswordResetController::class, 'reset'])
        ->middleware('throttle:login')
        ->name('password.update');
});

Route::post('/logout', [AuthController::class, 'logout'])
    ->middleware('auth')
    ->name('logout');

/*
|--------------------------------------------------------------------------
| Email verification
|--------------------------------------------------------------------------
*/
Route::middleware('auth')->group(function () {
    Route::get('/email/verify', [EmailVerificationController::class, 'notice'])
        ->name('verification.notice');

    Route::get('/email/verify/{id}/{hash}', [EmailVerificationController::class, 'verify'])
        ->middleware(['signed', 'throttle:6,1'])
        ->name('verification.verify');

    Route::post('/email/verification-notification', [EmailVerificationController::class, 'resend'])
        ->middleware('throttle:6,1')
        ->name('verification.send');
});

/*
|--------------------------------------------------------------------------
| Stripe webhook — Stripe POSTs here, verifies signature, dispatches to handler.
| Exempted from CSRF in bootstrap/app.php.
|--------------------------------------------------------------------------
*/
Route::post('/stripe/webhook', [StripeWebhookController::class, 'handle'])
    ->name('stripe.webhook');

/*
|--------------------------------------------------------------------------
| Paymob webhook — Paymob POSTs the transaction callback here; the handler
| verifies the HMAC-SHA512 signature before activating the subscription.
| Exempted from CSRF in bootstrap/app.php.
|--------------------------------------------------------------------------
*/
Route::post('/paymob/webhook', [PaymobWebhookController::class, 'handle'])
    ->name('paymob.webhook');

/*
|--------------------------------------------------------------------------
| Meta messaging webhook — single endpoint shared by the WhatsApp, Messenger
| and Instagram-DM inbox connections. GET answers Meta's verification
| challenge; POST receives message/status events (signature-verified via the
| app secret, then queued). Exempted from CSRF in bootstrap/app.php.
|--------------------------------------------------------------------------
*/
Route::get('/webhooks/meta',  [\App\Http\Controllers\MetaWebhookController::class, 'verify']);
Route::post('/webhooks/meta', [\App\Http\Controllers\MetaWebhookController::class, 'handle']);

/*
|--------------------------------------------------------------------------
| Invitation accept (public). Token is opaque; route renders the page that
| then calls /api/public/invitations/{token} for details and prompts login
| or registration with the invited email.
|--------------------------------------------------------------------------
*/
Route::get('/invitations/{token}', fn (string $token) => Inertia::render('Auth/AcceptInvitation', ['token' => $token]))
    ->name('invitations.show');

/*
|--------------------------------------------------------------------------
| Public marketing pages — every link in the landing Nav/Footer resolves
|--------------------------------------------------------------------------
*/
// Each marketing page renders a real, content-complete Inertia page.
Route::get('/pricing',          fn () => Inertia::render('Marketing/Pricing'))->name('landing.pricing');
Route::get('/agent',            fn () => Inertia::render('Marketing/Agent'))->name('landing.agent');
Route::get('/tools',            fn () => Inertia::render('Marketing/Tools'))->name('landing.tools');
Route::get('/compare',          fn () => Inertia::render('Marketing/Compare'))->name('landing.compare');
Route::get('/enterprise',       fn () => Inertia::render('Marketing/Enterprise'))->name('landing.enterprise');
Route::get('/hiring',           fn () => Inertia::render('Marketing/Hiring'))->name('landing.hiring');
Route::get('/blog',             fn () => Inertia::render('Marketing/Blog'))->name('landing.blog');
Route::get('/blog/{id}',        fn (string $id) => Inertia::render('Marketing/BlogPost', ['id' => (int) $id]))
    ->whereNumber('id')
    ->name('landing.blog.show');
Route::get('/news',             fn () => Inertia::render('Marketing/News'))->name('landing.news');
Route::get('/terms-of-service', fn () => Inertia::render('Marketing/Terms'))->name('landing.terms');
Route::get('/privacy-policy',   fn () => Inertia::render('Marketing/Privacy'))->name('landing.privacy');
Route::get('/features',         fn () => Inertia::render('Marketing/Features'))->name('landing.features');
Route::get('/about',            fn () => Inertia::render('Marketing/About'))->name('landing.about');
Route::get('/contact',          fn () => Inertia::render('Marketing/Contact'))->name('landing.contact');
Route::get('/docs',             fn () => Inertia::render('Marketing/Docs'))->name('landing.docs');
// Pages from the MayaOS design that have no real content yet: "Coming soon".
Route::get('/{page}',           fn (string $page) => Inertia::render('Marketing/SoonPage', ['page' => $page]))
    ->whereIn('page', ['customers', 'status', 'security', 'dpa'])
    ->name('landing.soon');
Route::redirect('/careers',   '/hiring');
Route::redirect('/changelog', '/news');

// Meta data deletion compliance — instructions page and signed_request callbacks
Route::get('/data-deletion-instructions', [DataDeletionController::class, 'instructions'])->name('data-deletion.instructions');
Route::get('/data-deletion/status/{code}', [DataDeletionController::class, 'status'])->name('data-deletion.status');
Route::post('/data-deletion/facebook/callback',  [DataDeletionController::class, 'facebookCallback']);
Route::post('/data-deletion/instagram/callback', [DataDeletionController::class, 'instagramCallback']);
Route::post('/data-deletion/threads/callback',   [DataDeletionController::class, 'threadsCallback']);

/*
|--------------------------------------------------------------------------
| Authenticated SPA Routes
|--------------------------------------------------------------------------
*/
Route::middleware(['auth', 'org'])->group(function () {
    Route::get('/dashboard',      fn () => Inertia::render('App/Dashboard'))->name('dashboard');
    Route::get('/calendar',       fn () => Inertia::render('App/Calendar'))->name('calendar');
    Route::get('/ads',            fn () => Inertia::render('App/Ads'))->name('ads');
    Route::get('/ads-manager',    fn () => Inertia::render('App/AdsManager'))->name('ads-manager');
    Route::get('/tiktok-ads-manager', fn () => Inertia::render('App/TikTokAdsManager'))->name('tiktok-ads-manager');
    Route::get('/linkedin-ads-manager', fn () => Inertia::render('App/LinkedInAdsManager'))->name('linkedin-ads-manager');
    Route::get('/twitter-ads-manager', fn () => Inertia::render('App/TwitterAdsManager'))->name('twitter-ads-manager');
    Route::get('/google-ads-manager', fn () => Inertia::render('App/GoogleAdsManager'))->name('google-ads-manager');
    Route::get('/strategy',       fn () => Inertia::render('App/Strategy'))->name('strategy');
    Route::get('/marketing',      fn () => Inertia::render('App/Marketing'))->name('marketing');
    Route::get('/media',          fn () => Inertia::render('App/Media'))->name('media');
    Route::get('/analytics',      fn () => Inertia::render('App/Analytics'))->name('analytics');
    Route::get('/inbox',          fn () => Inertia::render('App/Inbox'))->name('inbox');
    Route::get('/profile',        fn () => Inertia::render('App/Profile'))->name('profile');
    Route::get('/settings',       fn () => Inertia::render('App/Settings'))->name('settings');
    Route::get('/settings/team',  fn () => Inertia::render('App/Settings'))->name('settings.team');
    Route::get('/billing',        fn () => Inertia::render('App/Billing'))->name('billing');
    Route::get('/integrations',   fn () => Inertia::render('App/Integrations'))->name('integrations');

    // One post's details — linked from the "post failed" email and the
    // notification bell. Ownership is enforced by GET /api/posts/{id}.
    Route::get('/posts/{id}',     fn (string $id) => Inertia::render('App/Post', ['id' => $id]))->name('posts.page');

   // OAuth connect/callback — must be in web.php (session-based, browser redirects)
    Route::get('/integrations/connect/{identifier}',  [IntegrationController::class, 'redirect'])->name('integrations.connect');

    // TikTok callback uses a generic "/oauth" path (TikTok review requires the
    // redirect URI not contain the word "tiktok"), so it must be registered
    // BEFORE the wildcard route below — otherwise {identifier} would swallow
    // it and try to load a provider literally named "oauth".
    Route::get('/integrations/callback/oauth', [IntegrationController::class, 'callback'])
        ->name('integrations.callback.oauth')
        ->defaults('identifier', 'tiktok');

    // TikTok requires a redirect URI without "tiktok" in its path. Keep the
    // analytics connection separate from posting without exposing that word.
    Route::get('/integrations/callback/analytics', [IntegrationController::class, 'callback'])
        ->name('integrations.callback.analytics')
        ->defaults('identifier', 'tiktok_page_insights');

    Route::get('/integrations/callback/{identifier}', [IntegrationController::class, 'callback'])->name('integrations.callback');

    // Admin (super-admin only). The admin middleware enforces the check;
    // pages without the role get a 403 from the API anyway, but blocking the
    // page here avoids rendering empty admin shell to non-admins.
    Route::middleware('admin')->group(function () {
        Route::get('/admin',        fn () => Inertia::render('App/Admin'))->name('admin');
        Route::get('/admin/users',  fn () => Inertia::render('App/Admin'))->name('admin.users');
    });

    // MayaOS modules that have no backend yet: each shows a "Coming soon" page.
    // Keep this list in sync with SOON_MODULES in Components/Layout/nav.ts.
    Route::get('/{module}', fn (string $module) => Inertia::render('App/ComingSoon', ['module' => $module]))
        ->whereIn('module', [
            'operations-hub', 'sales', 'hr', 'finance', 'products', 'time', 'legal-advisor',
            'support', 'call-center', 'website', 'smart-automations', 'reputation-intelligence',
            'google-scoring', 'usage', 'ai-agent',
        ])
        ->name('coming-soon');

    // SPA fallback — anything else still authenticated renders the Dashboard shell
    Route::get('/{any}', fn () => Inertia::render('App/Dashboard'))
        ->where('any', '^(?!api|sanctum|storage|stripe|paymob|oauth|resend|up|build).*$')
        ->name('spa');
});
