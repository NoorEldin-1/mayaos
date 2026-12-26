<?php

namespace Tests\Feature\Api;

use App\Enums\Role;
use App\Models\Organization;
use App\Models\User;
use App\Models\UserOrganization;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class NotificationPrefsApiTest extends TestCase
{
    use RefreshDatabase;

    private function withOrg(): User
    {
        $user = User::factory()->create();
        $org  = Organization::create(['name' => 'T']);
        UserOrganization::create([
            'user_id'         => $user->id,
            'organization_id' => $org->id,
            'role'            => Role::SUPERADMIN,
        ]);
        $this->withSession(['organization_id' => $org->id]);
        return $user;
    }

    public function test_unauthenticated_returns_401(): void
    {
        $this->getJson('/api/settings/notifications')->assertUnauthorized();
    }

    public function test_returns_defaults_for_new_user(): void
    {
        $user = $this->withOrg();
        $response = $this->actingAs($user)->getJson('/api/settings/notifications');

        $response->assertOk()
            ->assertJsonPath('notification_prefs.email.post_published', true)
            ->assertJsonPath('notification_prefs.email.post_failed', true)
            ->assertJsonPath('notification_prefs.push.post_failed', true);
    }

    public function test_user_can_update_prefs(): void
    {
        $user = $this->withOrg();

        $response = $this->actingAs($user)->putJson('/api/settings/notifications', [
            'notification_prefs' => [
                'email' => ['post_published' => false, 'post_failed' => true,  'weekly_digest' => true],
                'push'  => ['post_published' => true,  'post_failed' => false],
            ],
        ]);

        $response->assertOk();
        $fresh = $user->fresh();
        $this->assertFalse($fresh->wantsEmail('post_published'));
        $this->assertTrue($fresh->wantsEmail('weekly_digest'));
        $this->assertTrue($fresh->wantsPush('post_published'));
        $this->assertFalse($fresh->wantsPush('post_failed'));
    }

    public function test_invalid_payload_rejected(): void
    {
        $user = $this->withOrg();
        $this->actingAs($user)
            ->putJson('/api/settings/notifications', ['notification_prefs' => 'not-an-array'])
            ->assertStatus(422);
    }
}
