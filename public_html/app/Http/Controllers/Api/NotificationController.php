<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\UserNotification;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class NotificationController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $query = UserNotification::query()
            ->where('user_id', $request->user()->id)
            ->orderByDesc('created_at');

        if ($request->boolean('unread')) {
            $query->whereNull('read_at');
        }

        $limit = min(max((int) $request->input('limit', 20), 1), 100);

        $items  = $query->limit($limit)->get(['id', 'content', 'type', 'url', 'data', 'read_at', 'created_at']);
        $unread = UserNotification::where('user_id', $request->user()->id)->whereNull('read_at')->count();

        return response()->json([
            'items'        => $items,
            'unread_count' => $unread,
        ]);
    }

    public function markRead(Request $request, string $id): JsonResponse
    {
        $notif = UserNotification::where('user_id', $request->user()->id)->findOrFail($id);
        if (! $notif->read_at) {
            $notif->update(['read_at' => now()]);
        }
        return response()->json(['ok' => true]);
    }

    public function markAllRead(Request $request): JsonResponse
    {
        UserNotification::where('user_id', $request->user()->id)
            ->whereNull('read_at')
            ->update(['read_at' => now()]);
        return response()->json(['ok' => true]);
    }
}
