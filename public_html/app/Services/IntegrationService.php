<?php

namespace App\Services;

use App\Models\Integration;
use App\Repositories\IntegrationRepository;
use App\Support\Cuid;
use Illuminate\Database\Eloquent\Collection;

class IntegrationService extends BaseService
{
    public function __construct(private readonly IntegrationRepository $repo)
    {
        parent::__construct($repo);
    }

    public function forOrganization(string $orgId): Collection
    {
        return $this->repo->forOrganization($orgId);
    }

    public function createWithCuid(array $data): Integration
    {
        $data['id'] = $data['id'] ?? Cuid::generate();

        return $this->repo->create($data);
    }

    public function disable(string $id): Integration
    {
        return $this->repo->update($id, ['disabled' => true]);
    }

    public function enable(string $id): Integration
    {
        return $this->repo->update($id, ['disabled' => false]);
    }

    public function updateTokens(string $id, array $tokens): Integration
    {
        return $this->repo->update($id, array_filter($tokens));
    }
}
