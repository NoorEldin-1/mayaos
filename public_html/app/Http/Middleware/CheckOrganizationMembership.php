<?php

namespace App\Http\Middleware;

use App\Enums\Role;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class CheckOrganizationMembership
{
    private const RANK = [
        'USER'       => 1,
        'ADMIN'      => 2,
        'SUPERADMIN' => 3,
    ];

    public function handle(Request $request, Closure $next, string $role = 'USER'): Response
    {
        $user         = $request->user();
        $organization = app('current.organization');

        if (! $user || ! $organization) {
            return response()->json(['message' => 'Organization context required.'], 403);
        }

        $pivot = $user->organizations()
            ->where('organizations.id', $organization->id)
            ->first()?->pivot;

        if (! $pivot || $pivot->disabled) {
            return response()->json(['message' => 'Access denied.'], 403);
        }

        $userRoleValue     = $pivot->role instanceof Role ? $pivot->role->value : (string) $pivot->role;
        $requiredRoleValue = Role::from($role)->value;

        if (self::RANK[$userRoleValue] < self::RANK[$requiredRoleValue]) {
            return response()->json(['message' => 'Insufficient permissions.'], 403);
        }

        $request->attributes->set('org_role', $userRoleValue);

        return $next($request);
    }
}
