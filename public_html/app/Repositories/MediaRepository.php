<?php

namespace App\Repositories;

use App\Models\Media;
use Illuminate\Pagination\LengthAwarePaginator;

class MediaRepository extends BaseRepository
{
    public function __construct(Media $model)
    {
        parent::__construct($model);
    }

    public function forOrganization(string $orgId, int $perPage = 40): LengthAwarePaginator
    {
        return $this->model
            ->where('organization_id', $orgId)
            ->latest()
            ->paginate($perPage);
    }

    public function createForOrg(string $orgId, array $data): Media
    {
        return $this->model->create(array_merge($data, ['organization_id' => $orgId]));
    }
}
