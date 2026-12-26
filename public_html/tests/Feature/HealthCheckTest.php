<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class HealthCheckTest extends TestCase
{
    use RefreshDatabase;

    public function test_health_endpoint_returns_200(): void
    {
        $this->get('/up')->assertOk();
    }

    public function test_migrations_run_on_sqlite(): void
    {
        $this->assertTrue(\Schema::hasTable('users'));
        $this->assertTrue(\Schema::hasTable('organizations'));
        $this->assertTrue(\Schema::hasTable('integrations'));
        $this->assertTrue(\Schema::hasTable('posts'));
        $this->assertTrue(\Schema::hasTable('notifications'));
    }
}
