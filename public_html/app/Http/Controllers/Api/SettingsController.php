<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Organization;
use App\Models\UserOrganization;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class SettingsController extends Controller
{
    public function index(): JsonResponse
    {
        $org = $this->currentOrg();

        return response()->json([
            'organization' => $org->only([
                'id', 'name', 'shortlink', 'subscription_tier', 'subscription_expires_at',
            ]),
        ]);
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name'      => ['sometimes', 'string', 'max:100'],
            'shortlink' => ['sometimes', 'in:NO,ALL,MIXED'],
        ]);

        $org = $this->currentOrg();
        $org->update($data);

        return response()->json($org->fresh()->only([
            'id', 'name', 'shortlink', 'subscription_tier',
        ]));
    }

    public function notificationPrefs(Request $request): JsonResponse
    {
        $user = $request->user();
        return response()->json([
            'notification_prefs' => $user->getEffectiveNotificationPrefs(),
        ]);
    }

    public function updateNotificationPrefs(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'notification_prefs'                       => ['required', 'array'],
            'notification_prefs.email'                 => ['array'],
            'notification_prefs.email.post_published'  => ['boolean'],
            'notification_prefs.email.post_failed'     => ['boolean'],
            'notification_prefs.email.weekly_digest'   => ['boolean'],
            'notification_prefs.push'                  => ['array'],
            'notification_prefs.push.post_published'   => ['boolean'],
            'notification_prefs.push.post_failed'      => ['boolean'],
        ]);

        $request->user()->update(['notification_prefs' => $validated['notification_prefs']]);

        return response()->json([
            'notification_prefs' => $request->user()->fresh()->getEffectiveNotificationPrefs(),
        ]);
    }

    public function team(): JsonResponse
    {
        $org     = $this->currentOrg();
        $members = UserOrganization::with('user:id,name,email')
            ->where('organization_id', $org->id)
            ->get()
            ->map(fn ($uo) => [
                'user'     => $uo->user->only(['id', 'name', 'email']),
                'role'     => $uo->role,
                'disabled' => $uo->disabled,
            ]);

        return response()->json(['members' => $members]);
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }
}
