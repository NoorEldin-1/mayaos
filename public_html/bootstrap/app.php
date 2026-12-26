<?php

use App\Http\Middleware\CheckOrganizationMembership;
use App\Http\Middleware\HandleInertiaRequests;
use App\Http\Middleware\IdentifyOrganization;
use App\Http\Middleware\SecurityHeaders;
use App\Http\Middleware\SuperAdmin;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        channels: __DIR__.'/../routes/channels.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // Stateful SPA sessions for Sanctum
        $middleware->statefulApi();

        // Inertia + security headers on every web request
        $middleware->web(append: [HandleInertiaRequests::class, SecurityHeaders::class]);

        // Security headers on API responses too
        $middleware->api(append: [SecurityHeaders::class]);

        // Exempt Stripe's webhook from CSRF — it's authenticated via signed header.
        // Meta data deletion callbacks are authenticated via signed_request payload.
        $middleware->validateCsrfTokens(except: [
            'stripe/webhook',
            'paymob/webhook',
            'webhooks/meta',
            'data-deletion/facebook/callback',
            'data-deletion/instagram/callback',
            'data-deletion/threads/callback',
        ]);

        // Custom middleware aliases
        $middleware->alias([
            'org'        => IdentifyOrganization::class,
            'org.member' => CheckOrganizationMembership::class,
            'admin'      => SuperAdmin::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        // A 419 means the CSRF token no longer matches (e.g. the session
        // expired mid-page). Redirect back with a flash instead of the error
        // page — the round-trip issues a fresh XSRF-TOKEN cookie, so the
        // user's retry succeeds.
        $exceptions->respond(function ($response, $exception, $request) {
            if ($response->getStatusCode() === 419) {
                return back()->with(['error' => 'The page expired, please try again.']);
            }
            return $response;
        });
    })->create();
