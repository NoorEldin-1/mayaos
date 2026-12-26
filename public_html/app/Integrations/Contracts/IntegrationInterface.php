<?php

namespace App\Integrations\Contracts;

use App\Models\Integration;

interface IntegrationInterface
{
    /**
     * Unique snake_case identifier for this provider (e.g. "twitter", "linkedin_page").
     */
    public function identifier(): string;

    /**
     * Human-readable name shown in the UI.
     */
    public function name(): string;

    /**
     * Redirect the user to the OAuth authorization URL.
     */
    public function redirectUrl(): string;

    /**
     * Handle the OAuth callback and return the integration data to persist.
     * Must return an array matching Integration fillable fields.
     */
    public function handleCallback(array $params): array;

    /**
     * Publish a post via this integration.
     */
    public function publish(Integration $integration, array $postData): array;

    /**
     * Refresh the access token if expired.
     */
    public function refreshToken(Integration $integration): Integration;

    /**
     * Fetch available mentions/autocomplete data for the mention picker.
     */
    public function mentions(Integration $integration, string $query): array;
}
