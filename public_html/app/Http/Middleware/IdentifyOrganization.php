<?php

namespace App\Http\Middleware;

use App\Models\Organization;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class IdentifyOrganization
{
    public function handle(Request $request, Closure $next): Response
    {
        $orgId = $request->header('X-Organization-Id')
            ?? $request->query('organization_id')
            ?? ($request->hasSession() ? $request->session()->get('organization_id') : null);

        $organization = null;

        if (! $orgId && $request->user()) {
            // Fall back to the user's first organization
            $organization = $request->user()->organizations()->first();
        } elseif ($orgId) {
            $organization = Organization::find($orgId);
        }

        // Always bind the instance (even as null) so the controllers can call app('current.organization') safely
        app()->instance('current.organization', $organization);

        if ($organization) {
            $request->attributes->set('organization', $organization);

            if ($request->hasSession()) {
                $request->session()->put('organization_id', $organization->id);
            }
        }

        return $next($request);
    }
}
