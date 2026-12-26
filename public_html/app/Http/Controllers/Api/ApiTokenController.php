<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Laravel\Sanctum\PersonalAccessToken;

class ApiTokenController extends Controller
{
    /** Abilities a user can grant when creating a token. */
    private const ALLOWED_ABILITIES = [
        'posts:read', 'posts:write',
        'integrations:read',
        'media:read', 'media:write',
        'analytics:read',
        'notifications:read',
        '*', // full access — equivalent to a session cookie
    ];

    public function index(Request $request): JsonResponse
    {
        $tokens = $request->user()->tokens()->latest()->get()
            ->map(fn (PersonalAccessToken $t) => [
                'id'              => $t->id,
                'name'            => $t->name,
                'abilities'       => $t->abilities,
                'last_used_at'    => $t->last_used_at?->toIso8601String(),
                'created_at'      => $t->created_at?->toIso8601String(),
                // Show last 4 chars so users can identify which token is which.
                'token_preview'   => substr($t->token, -4),
            ]);

        return response()->json(['tokens' => $tokens]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name'         => ['required', 'string', 'max:100'],
            'abilities'    => ['nullable', 'array'],
            'abilities.*'  => ['string'],
        ]);

        $abilities = $data['abilities'] ?? ['*'];

        foreach ($abilities as $ability) {
            abort_unless(
                in_array($ability, self::ALLOWED_ABILITIES, true),
                422,
                "Unknown ability: {$ability}",
            );
        }

        // Plaintext token is only available once, at creation time.
        $token = $request->user()->createToken($data['name'], $abilities);

        return response()->json([
            'message'    => 'Token created. Copy it now — it will not be shown again.',
            'token'      => $token->plainTextToken,
            'id'         => $token->accessToken->id,
            'name'       => $token->accessToken->name,
            'abilities'  => $token->accessToken->abilities,
            'created_at' => $token->accessToken->created_at?->toIso8601String(),
        ], 201);
    }

    public function destroy(Request $request, string $id): JsonResponse
    {
        $deleted = $request->user()->tokens()->where('id', $id)->delete();

        abort_unless($deleted > 0, 404, 'Token not found.');

        return response()->json(['message' => 'Token revoked.']);
    }
}
