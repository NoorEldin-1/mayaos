<?php

namespace Tests\Feature\Auth;

use App\Enums\Role;
use App\Mail\WelcomeMail;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Mail;
use Tests\TestCase;

class RegisterTest extends TestCase
{
    use RefreshDatabase;

    public function test_register_page_renders(): void
    {
        $this->get('/register')->assertOk();
    }

    public function test_user_can_register_and_get_workspace(): void
    {
        Mail::fake();

        $response = $this->from('/register')->post('/register', [
            'email'    => 'alice@example.com',
            'password' => 'strongpassword123',
            'company'  => 'Acme Inc',
        ]);

        $response->assertRedirect('/dashboard');

        $user = User::where('email', 'alice@example.com')->first();
        $this->assertNotNull($user);
        $this->assertSame('Alice', $user->name);
        $this->assertAuthenticatedAs($user);

        $orgs = $user->organizations;
        $this->assertCount(1, $orgs);
        $this->assertSame('Acme Inc', $orgs->first()->name);
        $this->assertSame(Role::SUPERADMIN, $orgs->first()->pivot->role);

        Mail::assertQueued(WelcomeMail::class, function (WelcomeMail $m) use ($user) {
            return $m->hasTo($user->email);
        });
    }

    public function test_duplicate_email_is_rejected(): void
    {
        User::factory()->create(['email' => 'taken@example.com']);

        $this->from('/register')->post('/register', [
            'email'    => 'taken@example.com',
            'password' => 'somepassword123',
            'company'  => 'Some Co',
        ])->assertSessionHasErrors('email');
    }

    public function test_password_must_be_at_least_8_chars(): void
    {
        $this->from('/register')->post('/register', [
            'email'    => 'short@example.com',
            'password' => 'abc',
            'company'  => 'Some Co',
        ])->assertSessionHasErrors('password');
    }

    public function test_company_is_required(): void
    {
        $this->from('/register')->post('/register', [
            'email'    => 'nocompany@example.com',
            'password' => 'goodpassword123',
        ])->assertSessionHasErrors('company');
    }
}
