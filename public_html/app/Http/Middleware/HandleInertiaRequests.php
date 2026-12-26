<?php

namespace App\Http\Middleware;

use App\Models\Organization;
use Illuminate\Http\Request;
use Inertia\Middleware;

class HandleInertiaRequests extends Middleware
{
    protected $rootView = 'app';

    public function version(Request $request): ?string
    {
        return parent::version($request);
    }

    public function share(Request $request): array
    {
        return array_merge(parent::share($request), [
            // Lazy-evaluated: runs at render time, after route middleware has populated bindings
            'auth' => fn () => [
                'user' => $request->user()?->only([
                    'id', 'name', 'email', 'isSuperAdmin', 'timezone',
                    'show_welcome_screen', 'weekly_digest', 'picture_id',
                ]),
            ],
            'organization' => function () {
                /** @var Organization|null $org */
                $org = app()->bound('current.organization') ? app('current.organization') : null;
                return $org?->only([
                    'id', 'name', 'subscription_tier', 'subscription_expires_at', 'shortlink',
                ]);
            },
            'flash' => [
                'success' => fn () => $request->session()->get('success'),
                'error'   => fn () => $request->session()->get('error'),
                'warning' => fn () => $request->session()->get('warning'),
                // Set once, right after OTP registration.
                'new_account_password' => fn () => $request->session()->get('new_account_password'),
            ],
            // Truthy when a super-admin is impersonating another user.
            'impersonating' => fn () => (bool) $request->session()->get('impersonator_id'),
        ]);
    }
}
