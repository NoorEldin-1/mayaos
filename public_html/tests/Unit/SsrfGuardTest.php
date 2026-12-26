<?php

namespace Tests\Unit;

use App\Support\SsrfGuard;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;

class SsrfGuardTest extends TestCase
{
    public function test_blocks_localhost(): void
    {
        $this->expectException(InvalidArgumentException::class);
        SsrfGuard::assertSafe('http://127.0.0.1/admin');
    }

    public function test_blocks_private_class_a(): void
    {
        $this->expectException(InvalidArgumentException::class);
        SsrfGuard::assertSafe('http://10.0.0.5/internal');
    }

    public function test_blocks_private_class_c(): void
    {
        $this->expectException(InvalidArgumentException::class);
        SsrfGuard::assertSafe('http://192.168.1.1/router');
    }

    public function test_blocks_aws_metadata_service(): void
    {
        $this->expectException(InvalidArgumentException::class);
        SsrfGuard::assertSafe('http://169.254.169.254/latest/meta-data/');
    }

    public function test_blocks_non_http_scheme(): void
    {
        $this->expectException(InvalidArgumentException::class);
        SsrfGuard::assertSafe('file:///etc/passwd');
    }

    public function test_blocks_ftp_scheme(): void
    {
        $this->expectException(InvalidArgumentException::class);
        SsrfGuard::assertSafe('ftp://example.com/');
    }

    public function test_blocks_invalid_url(): void
    {
        $this->expectException(InvalidArgumentException::class);
        SsrfGuard::assertSafe('not a url');
    }

    public function test_isSafe_returns_false_for_private(): void
    {
        $this->assertFalse(SsrfGuard::isSafe('http://127.0.0.1'));
        $this->assertFalse(SsrfGuard::isSafe('http://10.10.10.10'));
    }
}
