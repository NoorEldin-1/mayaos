<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Integration;
use App\Models\Webhook;
use App\Support\SsrfGuard;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;

class WebhookController extends Controller
{
    public function index(): JsonResponse
    {
        $org = $this->currentOrg();
        return response()->json(
            Webhook::where('organization_id', $org->id)->get()
        );
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name'           => ['required', 'string', 'max:100'],
            'url'            => ['required', 'string', 'max:2048'],
            'integration_id' => ['nullable', 'string'],
        ]);

        SsrfGuard::assertSafe($data['url']);

        $org     = $this->currentOrg();
        $webhook = Webhook::create([
            'name'            => $data['name'],
            'url'             => $data['url'],
            'organization_id' => $org->id,
        ]);

        if (! empty($data['integration_id'])) {
            $integration = Integration::where('id', $data['integration_id'])
                ->where('organization_id', $org->id)
                ->firstOrFail();
            $integration->webhooks()->syncWithoutDetaching([$webhook->id]);
        }

        return response()->json($webhook, 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $org     = $this->currentOrg();
        $webhook = Webhook::where('id', $id)->where('organization_id', $org->id)->firstOrFail();

        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:100'],
            'url'  => ['sometimes', 'string', 'max:2048'],
        ]);

        if (isset($data['url'])) {
            SsrfGuard::assertSafe($data['url']);
        }

        $webhook->update($data);

        return response()->json($webhook);
    }

    public function destroy(string $id): JsonResponse
    {
        $org     = $this->currentOrg();
        $webhook = Webhook::where('id', $id)->where('organization_id', $org->id)->firstOrFail();
        $webhook->delete();

        return response()->json(['message' => 'Deleted.']);
    }

    public function test(Request $request): JsonResponse
    {
        $data = $request->validate([
            'webhook_id' => ['required', 'string'],
        ]);

        $org     = $this->currentOrg();
        $webhook = Webhook::where('id', $data['webhook_id'])
            ->where('organization_id', $org->id)
            ->firstOrFail();

        SsrfGuard::assertSafe($webhook->url);

        $resp = Http::timeout(10)->post($webhook->url, [
            'event'   => 'webhook.test',
            'message' => 'Test from Kha Marketing',
        ]);

        return response()->json([
            'status' => $resp->status(),
            'ok'     => $resp->successful(),
        ]);
    }

    private function currentOrg(): \App\Models\Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }
}
