<?php

namespace App\Providers;

use App\Repositories\CustomerRepository;
use App\Repositories\IntegrationRepository;
use App\Repositories\MediaRepository;
use App\Repositories\OrganizationRepository;
use App\Repositories\PostRepository;
use App\Repositories\TagRepository;
use App\Services\CustomerService;
use App\Services\IntegrationService;
use App\Services\MediaService;
use App\Services\OrganizationService;
use App\Services\PostService;
use App\Services\TagService;
use Illuminate\Support\ServiceProvider;

class RepositoryServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(OrganizationRepository::class);
        $this->app->singleton(IntegrationRepository::class);
        $this->app->singleton(PostRepository::class);
        $this->app->singleton(CustomerRepository::class);
        $this->app->singleton(MediaRepository::class);
        $this->app->singleton(TagRepository::class);

        $this->app->singleton(OrganizationService::class);
        $this->app->singleton(IntegrationService::class);
        $this->app->singleton(PostService::class);
        $this->app->singleton(CustomerService::class);
        $this->app->singleton(MediaService::class);
        $this->app->singleton(TagService::class);
    }
}
