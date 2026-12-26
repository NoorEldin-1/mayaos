<?php

namespace App\Services;

use App\Repositories\BaseRepository;

abstract class BaseService
{
    public function __construct(protected BaseRepository $repository) {}

    public function find(string $id): mixed
    {
        return $this->repository->find($id);
    }

    public function findOrFail(string $id): mixed
    {
        return $this->repository->findOrFail($id);
    }

    public function create(array $data): mixed
    {
        return $this->repository->create($data);
    }

    public function update(string $id, array $data): mixed
    {
        return $this->repository->update($id, $data);
    }

    public function delete(string $id): bool
    {
        return $this->repository->delete($id);
    }
}
