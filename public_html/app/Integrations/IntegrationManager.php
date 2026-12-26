<?php

namespace App\Integrations;

use App\Integrations\Contracts\IntegrationInterface;
use App\Models\Integration;
use Illuminate\Support\Collection;
use InvalidArgumentException;

class IntegrationManager
{
    /** @var array<string, class-string<IntegrationInterface>> */
    private array $providers = [];

    public function register(string $identifier, string $class): void
    {
        $this->providers[$identifier] = $class;
    }

    public function get(string $identifier): IntegrationInterface
    {
        if (! isset($this->providers[$identifier])) {
            throw new InvalidArgumentException("Integration provider [{$identifier}] is not registered.");
        }

        return app($this->providers[$identifier]);
    }

    public function forIntegration(Integration $integration): IntegrationInterface
    {
        return $this->get($integration->identifier);
    }

    /** @return Collection<int, IntegrationInterface> */
    public function all(): Collection
    {
        return collect($this->providers)->map(fn ($class) => app($class));
    }

    public function identifiers(): array
    {
        return array_keys($this->providers);
    }

    public function has(string $identifier): bool
    {
        return isset($this->providers[$identifier]);
    }
}
