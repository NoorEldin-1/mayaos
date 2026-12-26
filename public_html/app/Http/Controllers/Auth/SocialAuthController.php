<?php

namespace App\Http\Controllers\Auth;

use App\Enums\Role;
use App\Enums\SubscriptionTier;
use App\Http\Controllers\Controller;
use App\Mail\WelcomeMail;
use App\Models\Organization;
use App\Models\User;
use App\Models\UserOrganization;
use Illuminate\Http\RedirectResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Laravel\Socialite\Facades\Socialite;

class SocialAuthController extends Controller
{
    private const SUPPORTED_PROVIDERS = ['google', 'github', 'twitter'];

    public function redirect(string $provider): RedirectResponse
    {
        abort_unless(in_array($provider, self::SUPPORTED_PROVIDERS, true), 404);

        return Socialite::driver($provider)->redirect();
    }

    public function callback(string $provider): RedirectResponse
    {
        abort_unless(in_array($provider, self::SUPPORTED_PROVIDERS, true), 404);

        try {
            $socialUser = Socialite::driver($provider)->user();
        } catch (\Throwable $e) {
            report($e);
            return redirect('/login')->with('error', ucfirst($provider) . ' sign-in failed. Please try again.');
        }

        // Accounts are matched by email, so a provider that shares none can't sign in.
        if (! filled($socialUser->getEmail())) {
            return redirect('/login')->with('error', ucfirst($provider) . ' did not share an email address with us. Please sign up with email instead.');
        }

        $user = DB::transaction(function () use ($socialUser, $provider) {
            $user = User::firstOrCreate(
                ['email' => $socialUser->getEmail()],
                [
                    'name'              => $socialUser->getName() ?: $socialUser->getNickname() ?: 'New User',
                    'provider_name'     => $provider,
                    'provider_id'       => $socialUser->getId(),
                    // OAuth providers verify emails before issuing a token — trust them.
                    'email_verified_at' => now(),
                ]
            );

            if ($user->wasRecentlyCreated) {
                $org = Organization::create([
                    'name'              => $user->name . "'s Workspace",
                    'subscription_tier' => SubscriptionTier::FREE,
                ]);

                UserOrganization::create([
                    'user_id'         => $user->id,
                    'organization_id' => $org->id,
                    'role'            => Role::SUPERADMIN,
                ]);
            }

            return $user;
        });

        Auth::login($user, remember: true);
        request()->session()->regenerate();

        $org = $user->organizations()->first();
        if ($org) {
            request()->session()->put('organization_id', $org->id);
        }

        if ($user->wasRecentlyCreated && $user->email) {
            Mail::to($user->email)->queue(new WelcomeMail($user));
        }

        return redirect()->intended('/dashboard');
    }
}
