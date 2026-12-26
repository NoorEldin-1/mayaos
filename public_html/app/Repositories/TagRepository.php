<?php

namespace App\Repositories;

use App\Models\Tag;
use Illuminate\Database\Eloquent\Collection;

class TagRepository extends BaseRepository
{
    public function __construct(Tag $model)
    {
        parent::__construct($model);
    }

    public function forOrganization(string $orgId): Collection
    {
        return Tag::where('organization_id', $orgId)->get();
    }
}
