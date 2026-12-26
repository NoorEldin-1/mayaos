<?php

namespace App\Http\Controllers;

use App\Models\Integration;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Inertia\Inertia;
use Inertia\Response;

class DataDeletionController extends Controller
{
    public function instructions(): Response
    {
        return Inertia::render('Marketing/DataDeletion');
    }

    public function facebookCallback(Request $request): JsonResponse
    {
        return $this->handleMetaCallback(
            $request,
            'facebook',
            (string) config('services.facebook.client_secret')
        );
    }

    public function instagramCallback(Request $request): JsonResponse
    {
        $secret = (string) (config('services.instagram.client_secret')
            ?: config('services.facebook.client_secret'));

        return $this->handleMetaCallback($request, 'instagram', $secret);
    }

    public function threadsCallback(Request $request): JsonResponse
    {
        $secret = (string) (config('services.threads.client_secret')
            ?: config('services.facebook.client_secret'));

        return $this->handleMetaCallback($request, 'threads', $secret);
    }

    public function status(string $code): Response
    {
        $row = DB::table('data_deletion_requests')
            ->where('confirmation_code', $code)
            ->first();

        return Inertia::render('Marketing/DataDeletionStatus', [
            'code'      => $code,
            'found'     => (bool) $row,
            'status'    => $row->status ?? null,
            'deleted'   => $row->integrations_deleted ?? 0,
            'createdAt' => $row->created_at ?? null,
        ]);
    }

    private function handleMetaCallback(Request $request, string $provider, string $appSecret): JsonResponse
    {
        $signed = (string) $request->input('signed_request', '');
        if ($signed === '' || $appSecret === '') {
            return response()->json(['error' => 'invalid_request'], 400);
        }

        $payload = $this->parseSignedRequest($signed, $appSecret);
        if (! $payload || empty($payload['user_id'])) {
            return response()->json(['error' => 'invalid_signature'], 400);
        }

        $userId = (string) $payload['user_id'];
        $code   = Str::random(40);

        $deleted = Integration::where('identifier', $provider)
            ->where('provider_identifier', $userId)
            ->delete();

        DB::table('data_deletion_requests')->insert([
            'confirmation_code'    => $code,
            'provider'             => $provider,
            'provider_user_id'     => $userId,
            'integrations_deleted' => $deleted,
            'status'               => 'completed',
            'created_at'           => now(),
            'updated_at'           => now(),
        ]);

        return response()->json([
            'url'               => url('/data-deletion/status/' . $code),
            'confirmation_code' => $code,
        ]);
    }

    private function parseSignedRequest(string $signed, string $appSecret): ?array
    {
        if (! str_contains($signed, '.')) {
            return null;
        }
        [$encodedSig, $encodedPayload] = explode('.', $signed, 2);

        $sig     = $this->b64UrlDecode($encodedSig);
        $payload = json_decode($this->b64UrlDecode($encodedPayload), true);
        if (! is_array($payload)) {
            return null;
        }

        $expected = hash_hmac('sha256', $encodedPayload, $appSecret, true);
        return hash_equals($expected, $sig) ? $payload : null;
    }

    private function b64UrlDecode(string $input): string
    {
        return base64_decode(strtr($input, '-_', '+/') . str_repeat('=', (4 - strlen($input) % 4) % 4));
    }
}
