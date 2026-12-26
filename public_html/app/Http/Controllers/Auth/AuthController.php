<?php

namespace App\Http\Controllers\Auth;

use App\Enums\Role;
use App\Enums\SubscriptionTier;
use App\Http\Controllers\Controller;
use App\Mail\RegistrationOtpMail;
use App\Mail\WelcomeMail;
use App\Models\Organization;
use App\Models\User;
use App\Models\UserOrganization;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Validation\ValidationException;

class AuthController extends Controller
{
    private const OTP_TTL_MINUTES = 10;
    private const OTP_RESEND_COOLDOWN_SECONDS = 60;
    private const OTP_MAX_ATTEMPTS = 5;

    public function sendRegisterOtp(Request $request): RedirectResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:255', 'unique:users,email'],
            'theme' => ['nullable', 'in:light,dark'],
        ]);

        $email = strtolower($data['email']);

        $existing = DB::table('registration_otps')->where('email', $email)->first();
        if ($existing && now()->diffInSeconds($existing->updated_at, true) < self::OTP_RESEND_COOLDOWN_SECONDS) {
            throw ValidationException::withMessages([
                'email' => 'A code was just sent. Please wait a minute before requesting another.',
            ]);
        }

        $code = (string) random_int(100000, 999999);

        DB::table('registration_otps')->updateOrInsert(
            ['email' => $email],
            [
                'code_hash'  => Hash::make($code),
                'attempts'   => 0,
                'expires_at' => now()->addMinutes(self::OTP_TTL_MINUTES),
                'created_at' => $existing->created_at ?? now(),
                'updated_at' => now(),
            ]
        );

        Mail::to($email)->send(new RegistrationOtpMail($code, $data['theme'] ?? 'dark'));

        return back();
    }

    public function register(Request $request): RedirectResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:255', 'unique:users,email'],
            'code'  => ['required', 'digits:6'],
        ]);

        $email = strtolower($data['email']);

        $otp = DB::table('registration_otps')->where('email', $email)->first();

        if (! $otp || now()->greaterThan($otp->expires_at)) {
            throw ValidationException::withMessages([
                'code' => 'This code has expired. Please request a new one.',
            ]);
        }

        if ($otp->attempts >= self::OTP_MAX_ATTEMPTS) {
            DB::table('registration_otps')->where('email', $email)->delete();
            throw ValidationException::withMessages([
                'code' => 'Too many incorrect attempts. Please request a new code.',
            ]);
        }

        if (! Hash::check($data['code'], $otp->code_hash)) {
            DB::table('registration_otps')->where('email', $email)->increment('attempts');
            throw ValidationException::withMessages([
                'code' => 'The code is incorrect.',
            ]);
        }

        DB::table('registration_otps')->where('email', $email)->delete();

        // User's display name is derived from the local part of the email
        // (e.g. "alice@acme.com" → "alice").
        $displayName = ucfirst(strtolower(strstr($email, '@', true) ?: $email));

        // Each account gets its own starter password, shown to the user once
        // on the dashboard. Unique per account so that knowing one account's
        // password never grants access to another.
        $starterPassword = $this->generateStarterPassword();

        $createdUser = DB::transaction(function () use ($email, $displayName, $starterPassword) {
            // The OTP proved ownership of the address, so the email is
            // verified from the start.
            $user = User::create([
                'name'              => $displayName,
                'email'             => $email,
                'password'          => Hash::make($starterPassword),
                'email_verified_at' => now(),
            ]);

            $org = Organization::create([
                'name'              => $displayName . "'s Workspace",
                'subscription_tier' => SubscriptionTier::FREE,
            ]);

            UserOrganization::create([
                'user_id'         => $user->id,
                'organization_id' => $org->id,
                'role'            => Role::SUPERADMIN,
            ]);

            Auth::login($user, remember: true);
            request()->session()->put('organization_id', $org->id);

            return $user;
        });

        $request->session()->regenerate();

        if ($createdUser) {
            Mail::to($createdUser->email)->queue(new WelcomeMail($createdUser));
        }

        // Read once by the dashboard to show the "here's your password" toast.
        return redirect()->intended('/dashboard')
            ->with('new_account_password', $starterPassword);
    }

    /**
     * Human-typable starter password: lowercase letters + digits, with the
     * easily-confused characters (0/o, 1/l/i) left out.
     */
    private function generateStarterPassword(int $length = 10): string
    {
        $alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
        $password = '';

        for ($i = 0; $i < $length; $i++) {
            $password .= $alphabet[random_int(0, strlen($alphabet) - 1)];
        }

        return $password;
    }

    public function login(Request $request): RedirectResponse
    {
        $credentials = $request->validate([
            'email'    => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        if (! Auth::attempt($credentials, $request->boolean('remember'))) {
            throw ValidationException::withMessages([
                'email' => 'The provided credentials are incorrect.',
            ]);
        }

        $request->session()->regenerate();

        /** @var User $user */
        $user = Auth::user();
        $org  = $user->organizations()->first();
        if ($org) {
            $request->session()->put('organization_id', $org->id);
        }

        return redirect()->intended('/dashboard');
    }

    public function logout(Request $request): RedirectResponse
    {
        Auth::guard('web')->logout();

        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return redirect('/login');
    }

    public function me(Request $request)
    {
        return response()->json($request->user()?->load('picture', 'organizations'));
    }
}
