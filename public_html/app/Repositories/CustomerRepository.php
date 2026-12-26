<?php

namespace App\Repositories;

use App\Models\Customer;
use Illuminate\Database\Eloquent\Collection;

class CustomerRepository extends BaseRepository
{
    public function __construct(Customer $model)
    {
        parent::__construct($model);
    }

    public function forOrganization(string $orgId): Collection
    {
        return Customer::where('organization_id', $orgId)->get();
    }
}
