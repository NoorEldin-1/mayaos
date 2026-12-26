<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Integrations\IntegrationManager;
use App\Integrations\Providers\WhatsAppIntegration;
use App\Models\Integration;
use App\Models\Organization;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * WhatsApp message templates for the org's connected WhatsApp number.
 * Templates are the only way to message a customer outside the 24-hour
 * service window; managing them is the whatsapp_business_management use case.
 */
class WhatsAppTemplateController extends Controller
{
    public function __construct(private readonly IntegrationManager $manager) {}

    public function index(): JsonResponse
    {
        [$integration, $provider] = $this->connection();

        try {
            $templates = collect($provider->listTemplates($integration))
                ->map(fn (array $t) => [
                    'id'       => $t['id'] ?? null,
                    'name'     => $t['name'] ?? '',
                    'status'   => $t['status'] ?? 'UNKNOWN',
                    'category' => $t['category'] ?? '',
                    'language' => $t['language'] ?? '',
                    'body'     => collect($t['components'] ?? [])
                        ->firstWhere('type', 'BODY')['text'] ?? '',
                ])
                ->values();
        } catch (\Throwable $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        return response()->json([
            'account'   => ['name' => $integration->name, 'number' => $integration->username],
            'templates' => $templates,
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            // Meta's template-name rules: lowercase letters, digits, underscores.
            'name'     => ['required', 'string', 'max:512', 'regex:/^[a-z0-9_]+$/'],
            'language' => ['required', 'string', 'in:en_US,en,ar'],
            'category' => ['required', 'string', 'in:UTILITY,MARKETING,AUTHENTICATION'],
            'body'     => ['required', 'string', 'max:1024'],
        ]);

        [$integration, $provider] = $this->connection();

        try {
            $created = $provider->createTemplate($integration, $data);
        } catch (\Throwable $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        return response()->json([
            'id'       => $created['id'] ?? null,
            'status'   => $created['status'] ?? 'PENDING',
            'category' => $created['category'] ?? $data['category'],
            'name'     => $data['name'],
            'language' => $data['language'],
            'body'     => $data['body'],
        ], 201);
    }

    /** @return array{0: Integration, 1: WhatsAppIntegration} */
    private function connection(): array
    {
        $org = $this->currentOrg();

        $integration = Integration::where('organization_id', $org->id)
            ->where('identifier', 'whatsapp')
            ->where('disabled', false)
            ->first();

        abort_if($integration === null, 404, 'No WhatsApp connection found.');

        $provider = $this->manager->get('whatsapp');
        abort_unless($provider instanceof WhatsAppIntegration, 500);

        return [$integration, $provider];
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');

        return $org;
    }
}
