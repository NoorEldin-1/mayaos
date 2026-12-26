<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Media;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;

class ProfileController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        $user = $request->user();

        return response()->json([
            'user' => [
                'id'                  => $user->id,
                'name'                => $user->name,
                'email'               => $user->email,
                'timezone'            => $user->timezone,
                'weekly_digest'       => (bool) $user->weekly_digest,
                'show_welcome_screen' => (bool) $user->show_welcome_screen,
                'picture'             => $user->picture?->only(['id', 'path']),
                'provider_name'       => $user->provider_name,
                'has_password'        => $user->password !== null,
                'created_at'          => $user->created_at?->toIso8601String(),
            ],
        ]);
    }

    public function update(Request $request): JsonResponse
    {
        $user = $request->user();

        $validated = $request->validate([
            'name'          => ['required', 'string', 'max:100'],
            'email'         => ['required', 'email', 'max:255', Rule::unique('users', 'email')->ignore($user->id)],
            'timezone'      => ['nullable', 'string', 'max:64'],
            'weekly_digest' => ['nullable', 'boolean'],
        ]);

        $user->update([
            'name'          => $validated['name'],
            'email'         => $validated['email'],
            'timezone'      => $validated['timezone']      ?? $user->timezone,
            'weekly_digest' => $validated['weekly_digest'] ?? $user->weekly_digest,
        ]);

        return response()->json([
            'message' => 'Profile updated successfully.',
            'user'    => $user->fresh()->only(['id', 'name', 'email', 'timezone', 'weekly_digest']),
        ]);
    }

    public function updatePassword(Request $request): JsonResponse
    {
        $user = $request->user();

        $rules = [
            'password'              => ['required', 'confirmed', Password::min(8)],
            'password_confirmation' => ['required', 'string'],
        ];

        // If the user already has a password, require the current one before changing.
        if ($user->password !== null) {
            $rules['current_password'] = ['required', 'string'];
        }

        $validated = $request->validate($rules);

        if ($user->password !== null && ! Hash::check($validated['current_password'], $user->password)) {
            return response()->json(['errors' => ['current_password' => ['Current password is incorrect.']]], 422);
        }

        $user->update(['password' => Hash::make($validated['password'])]);

        return response()->json(['message' => 'Password updated successfully.']);
    }

    public function updatePicture(Request $request): JsonResponse
    {
        $request->validate(['picture_id' => ['nullable', 'string']]);

        $user = $request->user();

        if ($request->input('picture_id') === null) {
            $user->update(['picture_id' => null]);
        } else {
            $media = Media::where('organization_id', $user->organizations()->first()?->id)
                ->findOrFail($request->input('picture_id'));
            $user->update(['picture_id' => $media->id]);
        }

        return response()->json([
            'picture' => $user->fresh()->picture?->only(['id', 'path']),
        ]);
    }

    public function destroy(Request $request): JsonResponse
    {
        $user = $request->user();

        $request->validate([
            'password' => $user->password ? ['required', 'string'] : ['nullable'],
            'confirm'  => ['required', 'in:DELETE'],
        ]);

        if ($user->password && ! Hash::check($request->input('password'), $user->password)) {
            return response()->json(['errors' => ['password' => ['Password is incorrect.']]], 422);
        }

        auth()->logout();
        $user->delete();

        return response()->json(['message' => 'Account deleted.']);
    }
}
