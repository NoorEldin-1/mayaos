<?php

namespace App\Repositories;

use App\Enums\PostState;
use App\Models\Post;
use Illuminate\Database\Eloquent\Collection;

class PostRepository extends BaseRepository
{
    public function __construct(Post $model)
    {
        parent::__construct($model);
    }

    public function forOrganization(string $orgId, int $perPage = 20): \Illuminate\Contracts\Pagination\LengthAwarePaginator
    {
        return Post::where('organization_id', $orgId)
            ->with(['integration', 'tags'])
            ->latest('published_at')
            ->paginate($perPage);
    }

    public function scheduled(): Collection
    {
        return Post::where('state', PostState::QUEUE)
            ->where('published_at', '<=', now())
            ->with(['integration', 'organization'])
            ->get();
    }

    public function forCalendar(string $orgId, string $from, string $to): Collection
    {
        return Post::where('organization_id', $orgId)
            ->whereBetween('published_at', [$from, $to])
            ->with(['integration', 'tags'])
            ->orderBy('published_at')
            ->get();
    }

    public function draftsForOrg(string $orgId): Collection
    {
        return Post::where('organization_id', $orgId)
            ->where('state', PostState::DRAFT)
            ->get();
    }
}
