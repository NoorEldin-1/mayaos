<?php

namespace Tests\Feature\Api;

use App\Enums\Role;
use App\Models\Integration;
use App\Models\Organization;
use App\Models\User;
use App\Models\UserOrganization;
use App\Support\Cuid;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class FacebookPageSelectionApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_user_can_select_an_authorized_facebook_page_without_exposing_tokens(): void
    {
        [$user, $organization] = $this->withOrganization();
        $integration = Integration::create([
            'id' => Cuid::generate(),
            'organization_id' => $organization->id,
            'name' => 'Facebook User',
            'identifier' => 'facebook',
            'provider_identifier' => 'facebook-user-id',
            'username' => 'facebook-user-id',
            'access_token' => 'user-token',
            'additional_settings' => [
                'selected_page_id' => 'page-a',
                'pages' => [
                    [
                        'id' => 'page-a',
                        'name' => 'Page A',
                        'access_token' => 'page-a-token',
                        'picture' => ['data' => ['url' => 'https://example.test/a.jpg']],
                    ],
                    [
                        'id' => 'page-b',
                        'name' => 'Page B',
                        'access_token' => 'page-b-token',
                        'picture' => ['data' => ['url' => 'https://example.test/b.jpg']],
                    ],
                ],
            ],
        ]);

        $this->actingAs($user)
            ->getJson('/api/integrations')
            ->assertOk()
            ->assertJsonPath('0.facebook_selected_page_id', 'page-a')
            ->assertJsonPath('0.facebook_pages.1.name', 'Page B')
            ->assertJsonMissing(['access_token' => 'page-b-token']);

        $this->actingAs($user)
            ->patchJson("/api/integrations/{$integration->id}/facebook-page", ['page_id' => 'page-b'])
            ->assertOk()
            ->assertJsonPath('name', 'Page B')
            ->assertJsonPath('facebook_selected_page_id', 'page-b')
            ->assertJsonMissing(['access_token' => 'page-b-token']);

        $fresh = $integration->fresh();
        $this->assertSame('page-b', $fresh->additional_settings['selected_page_id']);
        $this->assertSame('Page B', $fresh->name);
        $this->assertSame('page-b', $fresh->username);
    }

    private function withOrganization(): array
    {
        $user = User::factory()->create();
        $organization = Organization::create(['name' => 'Test Organization']);
        UserOrganization::create([
            'user_id' => $user->id,
            'organization_id' => $organization->id,
            'role' => Role::SUPERADMIN,
        ]);
        $this->withSession(['organization_id' => $organization->id]);

        return [$user, $organization];
    }
}
