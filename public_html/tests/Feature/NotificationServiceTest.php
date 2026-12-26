<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Events\NotificationCreated;
use App\Models\Organization;
use App\Models\User;
use App\Models\UserNotification;
use App\Models\UserOrganization;
use App\Services\NotificationService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;

class NotificationServiceTest extends TestCase
{
    use RefreshDatabase;

    public function test_creates_db_row_and_broadcasts(): void
    {
        Event::fake([NotificationCreated::class]);

        $user = User::factory()->create();
        $org  = Organization::create(['name' => 'Test Org']);
        UserOrganization::create([
            'user_id'         => $user->id,
            'organization_id' => $org->id,
            'role'            => Role::SUPERADMIN,
        ]);

        $service = app(NotificationService::class);
        $notif   = $service->notify($user, 'post_failed', 'Your post failed', '/posts/abc');

        $this->assertInstanceOf(UserNotification::class, $notif);
        $this->assertDatabaseHas('notifications', [
            'user_id' => $user->id,
            'type'    => 'post_failed',
            'content' => 'Your post failed',
            'url'     => '/posts/abc',
        ]);

        Event::assertDispatched(NotificationCreated::class, function (NotificationCreated $e) use ($notif) {
            return $e->notification->id === $notif->id;
        });
    }

    public function test_marks_notification_as_read(): void
    {
        $user = User::factory()->create();
        $org  = Organization::create(['name' => 'Test Org']);
        UserOrganization::create([
            'user_id'         => $user->id,
            'organization_id' => $org->id,
            'role'            => Role::SUPERADMIN,
        ]);

        $service = app(NotificationService::class);
        $notif   = $service->notify($user, 'post_published', 'Live now');

        $this->actingAs($user)
            ->post("/api/notifications/{$notif->id}/read")
            ->assertOk();

        $this->assertNotNull($notif->fresh()->read_at);
    }
}
