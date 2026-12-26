<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Organization;
use App\Models\Post;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

class AdminController extends Controller
{
    public function stats(): JsonResponse
    {
        return response()->json([
            'users'         => User::count(),
            'organizations' => Organization::count(),
            'posts'         => Post::count(),
            'posts_today'   => Post::whereDate('created_at', today())->count(),
            'errors'        => Post::where('state', 'ERROR')->count(),
        ]);
    }

    public function users(Request $request): JsonResponse
    {
        $q = (string) $request->query('q', '');

        $query = User::query()
            ->withCount('organizations')
            ->orderByDesc('created_at');

        if ($q !== '') {
            $query->where(function ($w) use ($q) {
                $w->where('email', 'like', "%{$q}%")
                  ->orWhere('name', 'like', "%{$q}%");
            });
        }

        $page = $query->paginate(50);

        return response()->json([
            'data' => $page->getCollection()->map(fn (User $u) => [
                'id'                  => $u->id,
                'name'                => $u->name,
                'email'               => $u->email,
                'isSuperAdmin'        => $u->isSuperAdmin,
                'email_verified_at'   => $u->email_verified_at?->toIso8601String(),
                'organizations_count' => $u->organizations_count,
                'created_at'          => $u->created_at?->toIso8601String(),
                'deleted_at'          => $u->deleted_at?->toIso8601String(),
            ]),
            'current_page' => $page->currentPage(),
            'last_page'    => $page->lastPage(),
            'total'        => $page->total(),
        ]);
    }

    public function disable(string $id): JsonResponse
    {
        $user = User::findOrFail($id);

        abort_if($user->id === Auth::id(), 422, 'Cannot disable your own account.');
        abort_if($user->isSuperAdmin,       422, 'Cannot disable another super-admin.');

        $user->delete(); // SoftDeletes

        return response()->json(['message' => 'User disabled.']);
    }

    public function restore(string $id): JsonResponse
    {
        $user = User::withTrashed()->findOrFail($id);
        $user->restore();

        return response()->json(['message' => 'User restored.']);
    }

    public function impersonate(Request $request, string $id): JsonResponse
    {
        $target = User::findOrFail($id);

        abort_if($target->id === Auth::id(), 422, 'Cannot impersonate yourself.');
        abort_if($target->isSuperAdmin,      422, 'Cannot impersonate another super-admin.');

        $request->session()->put('impersonator_id', Auth::id());
        Auth::login($target);
        $request->session()->regenerate();

        $org = $target->organizations()->first();
        if ($org) {
            $request->session()->put('organization_id', $org->id);
        }

        return response()->json(['message' => 'Now impersonating ' . $target->email]);
    }

    public function stopImpersonation(Request $request): JsonResponse
    {
        $originalId = $request->session()->pull('impersonator_id');
        abort_if(! $originalId, 404, 'Not currently impersonating.');

        $original = User::findOrFail($originalId);
        Auth::login($original);
        $request->session()->regenerate();

        return response()->json(['message' => 'Returned to ' . $original->email]);
    }
}
