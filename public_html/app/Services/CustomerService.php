<?php

namespace App\Services;

use App\Repositories\CustomerRepository;
use Illuminate\Database\Eloquent\Collection;

class CustomerService extends BaseService
{
    public function __construct(private readonly CustomerRepository $repo)
    {
        parent::__construct($repo);
    }

    public function forOrganization(string $orgId): Collection
    {
        return $this->repo->forOrganization($orgId);
    }
}
