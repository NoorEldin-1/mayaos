<?php

use Illuminate\Support\Facades\Broadcast;

Broadcast::channel('App.Models.User.{id}', function ($user, $id) {
    return (string) $user->id === (string) $id;
});

Broadcast::channel('user.{userId}', function ($user, string $userId) {
    return (string) $user->id === $userId;
});

// Messaging inbox — any member of the organization may listen for live
// conversation/message updates.
Broadcast::channel('org.{orgId}.messaging', function ($user, string $orgId) {
    return $user->organizations()->whereKey($orgId)->exists();
});
