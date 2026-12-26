<?php

namespace App\Http\Controllers\Api;

use App\Enums\Role;
use App\Http\Controllers\Controller;
use App\Mail\InvitationMail;
use App\Models\Organization;
use App\Models\OrganizationInvitation;
use App\Models\User;
use App\Models\UserOrganization;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;

class TeamController extends Controller
{
    public const INVITATION_TTL_DAYS = 7;

    public function index(): JsonResponse
    {
        $org = $this->currentOrg();

        $members = UserOrganization::with('user:id,name,email,picture_id')
            ->where('organization_id', $org->id)
            ->get()
            ->map(fn (UserOrganization $uo) => [
                'id'       => $uo->id,
                'user'     => $uo->user?->only(['id', 'name', 'email']),
                'role'     => $uo->role instanceof Role ? $uo->role->value : (string) $uo->role,
                'disabled' => (bool) $uo->disabled,
            ]);

        $invitations = OrganizationInvitation::where('organization_id', $org->id)
            ->whereNull('accepted_at')
            ->where('expires_at', '>', now())
            ->latest()
            ->get(['id', 'email', 'role', 'expires_at', 'created_at']);

        return response()->json([
            'members'     => $members,
            'invitations' => $invitations,
        ]);
    }

    public function invite(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:255'],
            'role'  => ['required', 'in:ADMIN,USER'],
        ]);

        $org    = $this->currentOrg();
        $email  = strtolower($data['email']);

        // Refuse if already a member.
        $alreadyMember = User::where('email', $email)
            ->whereHas('organizations', fn ($q) => $q->where('organizations.id', $org->id))
            ->exists();
        abort_if($alreadyMember, 422, 'This user is already a member of the organization.');

        $invitation = DB::transaction(function () use ($org, $request, $email, $data) {
            // Replace any existing pending invite for the same email/org.
            OrganizationInvitation::where('organization_id', $org->id)
                ->where('email', $email)
                ->delete();

            return OrganizationInvitation::create([
                'organization_id' => $org->id,
                'invited_by'      => $request->user()->id,
                'email'           => $email,
                'role'            => $data['role'],
                'token'           => Str::random(48),
                'expires_at'      => now()->addDays(self::INVITATION_TTL_DAYS),
            ]);
        });

        // Eager-load relations for the mailable view.
        $invitation->load('organization', 'inviter');
        Mail::to($email)->queue(new InvitationMail($invitation));

        return response()->json([
            'message'    => 'Invitation sent.',
            'invitation' => $invitation->only(['id', 'email', 'role', 'expires_at']),
        ], 201);
    }

    public function revoke(string $id): JsonResponse
    {
        $org = $this->currentOrg();

        $invitation = OrganizationInvitation::where('organization_id', $org->id)
            ->findOrFail($id);

        $invitation->delete();

        return response()->json(['message' => 'Invitation revoked.']);
    }

    public function changeRole(Request $request, string $userId): JsonResponse
    {
        $data = $request->validate([
            'role' => ['required', 'in:SUPERADMIN,ADMIN,USER'],
        ]);

        $org    = $this->currentOrg();
        $caller = $request->user();

        abort_if($caller->id === $userId, 422, 'You cannot change your own role.');

        $pivot = UserOrganization::where('organization_id', $org->id)
            ->where('user_id', $userId)
            ->firstOrFail();

        $pivot->update(['role' => $data['role']]);

        return response()->json([
            'message' => 'Role updated.',
            'member'  => [
                'user_id' => $userId,
                'role'    => $data['role'],
            ],
        ]);
    }

    public function remove(Request $request, string $userId): JsonResponse
    {
        $org    = $this->currentOrg();
        $caller = $request->user();

        abort_if($caller->id === $userId, 422, 'You cannot remove yourself.');

        $pivot = UserOrganization::where('organization_id', $org->id)
            ->where('user_id', $userId)
            ->firstOrFail();

        // Last super-admin guard: never leave an org without one.
        if ($pivot->role === Role::SUPERADMIN) {
            $remaining = UserOrganization::where('organization_id', $org->id)
                ->where('role', Role::SUPERADMIN->value)
                ->where('user_id', '!=', $userId)
                ->count();
            abort_if($remaining === 0, 422, 'Cannot remove the last super-admin.');
        }

        $pivot->delete();

        return response()->json(['message' => 'Member removed.']);
    }

    /** Public: shows invitation details on the accept page (no auth required). */
    public function show(string $token): JsonResponse
    {
        $invitation = OrganizationInvitation::with('organization:id,name', 'inviter:id,name,email')
            ->where('token', $token)
            ->firstOrFail();

        abort_if(! $invitation->isPending(), 410, 'This invitation has expired or already been accepted.');

        return response()->json([
            'email'        => $invitation->email,
            'role'         => $invitation->role instanceof Role ? $invitation->role->value : (string) $invitation->role,
            'organization' => $invitation->organization?->only(['id', 'name']),
            'inviter'      => $invitation->inviter?->only(['name', 'email']),
            'expires_at'   => $invitation->expires_at?->toIso8601String(),
        ]);
    }

    /** Authenticated: attaches the current user to the invitation's org. */
    public function accept(Request $request, string $token): JsonResponse
    {
        $invitation = OrganizationInvitation::where('token', $token)->firstOrFail();
        abort_if(! $invitation->isPending(), 410, 'This invitation has expired or already been accepted.');

        $user = $request->user();
        abort_if(
            strtolower($user->email) !== strtolower($invitation->email),
            403,
            'This invitation was sent to a different email. Please sign in with ' . $invitation->email . '.',
        );

        DB::transaction(function () use ($user, $invitation) {
            // Idempotency: if the membership somehow exists already, just mark accepted.
            UserOrganization::firstOrCreate(
                ['user_id' => $user->id, 'organization_id' => $invitation->organization_id],
                ['role' => $invitation->role->value, 'disabled' => false],
            );
            $invitation->update(['accepted_at' => now()]);
        });

        $request->session()->put('organization_id', $invitation->organization_id);

        return response()->json([
            'message'         => 'Invitation accepted.',
            'organization_id' => $invitation->organization_id,
        ]);
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }
}
