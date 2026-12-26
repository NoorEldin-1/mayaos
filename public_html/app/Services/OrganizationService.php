<?php

namespace App\Services;

use App\Models\Organization;
use App\Models\User;
use App\Models\UserOrganization;
use App\Enums\Role;
use App\Repositories\OrganizationRepository;
use Illuminate\Database\Eloquent\Collection;

class OrganizationService extends BaseService
{
    public function __construct(private readonly OrganizationRepository $repo)
    {
        parent::__construct($repo);
    }

    public function forUser(string $userId): Collection
    {
        return $this->repo->forUser($userId);
    }

    public function addMember(Organization $org, User $user, Role $role = Role::USER): UserOrganization
    {
        return UserOrganization::create([
            'organization_id' => $org->id,
            'user_id'         => $user->id,
            'role'            => $role,
        ]);
    }

    public function removeMember(Organization $org, string $userId): void
    {
        UserOrganization::where('organization_id', $org->id)
            ->where('user_id', $userId)
            ->delete();
    }

    public function updateMemberRole(Organization $org, string $userId, Role $role): void
    {
        UserOrganization::where('organization_id', $org->id)
            ->where('user_id', $userId)
            ->update(['role' => $role]);
    }
}
