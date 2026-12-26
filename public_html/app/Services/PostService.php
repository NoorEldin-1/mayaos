<?php

namespace App\Services;

use App\Enums\PostState;
use App\Models\Post;
use App\Repositories\PostRepository;
use App\Support\Cuid;

class PostService extends BaseService
{
    public function __construct(private readonly PostRepository $repo)
    {
        parent::__construct($repo);
    }

    public function createDraft(array $data): Post
    {
        $data['id']    = $data['id'] ?? Cuid::generate();
        $data['state'] = $data['state'] ?? PostState::DRAFT;

        return $this->repo->create($data);
    }

    public function forOrganization(string $orgId, int $perPage = 20)
    {
        return $this->repo->forOrganization($orgId, $perPage);
    }

    public function schedule(string $id, string $publishAt): Post
    {
        return $this->repo->update($id, [
            'state'        => PostState::QUEUE,
            'published_at' => $publishAt,
        ]);
    }

    public function markPublished(string $id, array $extra = []): Post
    {
        return $this->repo->update($id, array_merge(
            ['state' => PostState::PUBLISHED, 'error' => null],
            array_filter($extra, fn ($v) => $v !== null),
        ));
    }

    public function markError(string $id, ?string $message = null): Post
    {
        return $this->repo->update($id, [
            'state' => PostState::ERROR,
            'error' => $message ? mb_substr($message, 0, 1000) : null,
        ]);
    }

    public function getDueForPublishing(): \Illuminate\Database\Eloquent\Collection
    {
        return $this->repo->scheduled();
    }

    public function calendarPosts(string $orgId, string $from, string $to): \Illuminate\Database\Eloquent\Collection
    {
        return $this->repo->forCalendar($orgId, $from, $to);
    }
}
