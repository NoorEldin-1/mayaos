<?php

namespace App\Services;

use App\Repositories\TagRepository;
use Illuminate\Database\Eloquent\Collection;

class TagService extends BaseService
{
    public function __construct(private readonly TagRepository $repo)
    {
        parent::__construct($repo);
    }

    public function forOrganization(string $orgId): Collection
    {
        return $this->repo->forOrganization($orgId);
    }

    public function syncForPost(string $postId, array $tagIds): void
    {
        \App\Models\Post::findOrFail($postId)->tags()->sync($tagIds);
    }
}
