<?php
// This front controller is used only by the maya-os.com virtual host.
use Illuminate\Foundation\Bootstrap\LoadConfiguration;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;

define('LARAVEL_START', microtime(true));
$base = dirname(__DIR__).'/public_html';
if (is_file($maintenance = $base.'/storage/framework/maintenance.php')) {
    require $maintenance;
}
require $base.'/vendor/autoload.php';
$app = require $base.'/bootstrap/app.php';
$request = Request::capture();
if ($request->getHost() !== 'maya-os.com') {
    http_response_code(421);
    exit;
}
$app->afterBootstrapping(LoadConfiguration::class, static function ($app) {
    // Keep sessions host-only.
    $config = $app['config'];
    $config->set([
        'sanctum.stateful' => ['maya-os.com'],
        'session.domain' => null,
        'session.secure' => true,
        'session.cookie' => '__Host-kha_apex_session',
    ]);

    // Build OAuth callback URLs on this host, so a connect or social login
    // started here comes back to this host's session. Integration providers
    // read app.url at call time; Socialite reads services.*.redirect.
    // Storage URLs (filesystems config) keep the original APP_URL.
    $host = 'https://maya-os.com';
    $appUrl = rtrim((string) $config->get('app.url'), '/');
    foreach ((array) $config->get('services', []) as $name => $service) {
        $redirect = is_array($service) ? ($service['redirect'] ?? null) : null;
        if ($appUrl !== '' && is_string($redirect) && str_starts_with($redirect, $appUrl.'/')) {
            $config->set("services.$name.redirect", $host.substr($redirect, strlen($appUrl)));
        }
    }
    $config->set('app.url', $host);
});
$kernel = $app->make(Kernel::class);
$response = $kernel->handle($request);
if ($request->isMethod('GET') && $request->routeIs('home') && $response->getStatusCode() === 200) {
    // Preserve authentication redirects and Laravel's middleware, session and CSRF cookies.
    if ($request->headers->has('X-Inertia')) {
        $response = \Inertia\Inertia::location('https://maya-os.com/');
    } else {
        $response->setContent(file_get_contents(__DIR__.'/landing.html'));
        $response->headers->set('Content-Type', 'text/html; charset=UTF-8');
    }
}
if ($request->isSecure()) {
    // Do not impose the application's subdomain policy on other sites in this zone.
    $response->headers->set('Strict-Transport-Security', 'max-age=31536000');
}
$response->send();
$kernel->terminate($request, $response);
