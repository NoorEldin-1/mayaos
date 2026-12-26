<?php

namespace Tests\Unit;

use App\Casts\EncryptedString;
use App\Models\Integration;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Tests\TestCase;

class EncryptedStringCastTest extends TestCase
{
    use RefreshDatabase;

    public function test_set_encrypts_value(): void
    {
        $cast = new EncryptedString();
        $model = new Integration();

        $encrypted = $cast->set($model, 'access_token', 'secret-token-123', []);

        $this->assertNotNull($encrypted);
        $this->assertNotSame('secret-token-123', $encrypted);
        $this->assertSame('secret-token-123', Crypt::decryptString($encrypted));
    }

    public function test_get_decrypts_value(): void
    {
        $cast      = new EncryptedString();
        $model     = new Integration();
        $encrypted = Crypt::encryptString('my-token');

        $this->assertSame('my-token', $cast->get($model, 'access_token', $encrypted, []));
    }

    public function test_null_value_is_passthrough(): void
    {
        $cast  = new EncryptedString();
        $model = new Integration();

        $this->assertNull($cast->set($model, 'access_token', null, []));
        $this->assertNull($cast->get($model, 'access_token', null, []));
    }

    public function test_corrupted_value_returns_raw(): void
    {
        // If a token was stored uncrypted (legacy data) the cast must not crash.
        $cast  = new EncryptedString();
        $model = new Integration();

        $this->assertSame('plaintext-leftover', $cast->get($model, 'access_token', 'plaintext-leftover', []));
    }
}
