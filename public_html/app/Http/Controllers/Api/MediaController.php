<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Organization;
use App\Services\MediaService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class MediaController extends Controller
{
    public function __construct(private readonly MediaService $mediaService) {}

    public function index(): JsonResponse
    {
        $org  = $this->currentOrg();
        $page = $this->mediaService->forOrganization($org->id);

        $items = $page->getCollection()->map(fn ($m) => $this->shape($m));

        return response()->json([
            'data'         => $items,
            'current_page' => $page->currentPage(),
            'last_page'    => $page->lastPage(),
            'total'        => $page->total(),
        ]);
    }

    public function upload(Request $request): JsonResponse
    {
        $request->validate([
            // SVG intentionally excluded — can carry <script> XSS payloads when served
            // inline. If SVG support is needed, sanitize first via DOMDocument.
            // Audio formats are included for inbox voice notes. mp3 is what the
            // recorder produces (the one format Meta accepts on all channels);
            // the rest cover files an agent may attach directly.
            'file' => ['required', 'file', 'max:51200', 'mimes:jpg,jpeg,png,gif,webp,mp4,mov,avi,pdf,mp3,m4a,ogg,wav,aac'],
        ]);

        $org   = $this->currentOrg();
        $media = $this->mediaService->upload($request->file('file'), $org->id);

        return response()->json($this->shape($media), 201);
    }

    public function uploadFromUrl(Request $request): JsonResponse
    {
        $data = $request->validate([
            'url' => ['required', 'string', 'max:2048'],
        ]);

        $org   = $this->currentOrg();
        $media = $this->mediaService->uploadFromUrl($data['url'], $org->id);

        return response()->json($this->shape($media), 201);
    }

    public function destroy(string $id): JsonResponse
    {
        $org   = $this->currentOrg();
        $media = $this->mediaService->findOrFail($id);

        abort_unless($media->organization_id === $org->id, 404);

        $this->mediaService->deleteMedia($id);

        return response()->json(['message' => 'Deleted.']);
    }

    private function shape(\App\Models\Media $media): array
    {
        return [
            'id'         => $media->id,
            'name'       => $media->name,
            'ext'        => $media->ext,
            'size'       => $media->size,
            'url'        => $this->mediaService->publicUrl($media),
            'created_at' => $media->created_at?->toIso8601String(),
        ];
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }
}
