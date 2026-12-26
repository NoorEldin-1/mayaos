<?php

namespace App\Http\Controllers;

use App\Enums\Period;
use App\Enums\SubscriptionTier;
use App\Models\Organization;
use App\Models\Subscription;
use App\Services\PaymobService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * Receives Paymob transaction callbacks. Paymob POSTs {type, obj} and appends an
 * `hmac` query parameter we must verify before trusting the payment outcome.
 *
 * On a successful charge we activate the matching PENDING subscription and push
 * the organization's tier + expiry forward by the billing period (Paymob does
 * not auto-renew — renewal is a fresh checkout).
 */
class PaymobWebhookController extends Controller
{
    public function handle(Request $request, PaymobService $paymob): JsonResponse
    {
        $obj  = (array) $request->input('obj', []);
        $hmac = (string) ($request->query('hmac') ?? $request->input('hmac', ''));

        if (! $paymob->verifyHmac($obj, $hmac)) {
            Log::warning('Paymob webhook rejected: HMAC mismatch.');
            return response()->json(['error' => 'Invalid signature.'], 400);
        }

        // Only act on a successful, non-pending, non-error transaction.
        $success = (bool) ($obj['success'] ?? false);
        $pending = (bool) ($obj['pending'] ?? false);
        $error   = (bool) ($obj['error_occured'] ?? false);

        $reference = $this->extractReference($obj);
        if (! $reference) {
            return response()->json(['received' => true]);
        }

        $subscription = Subscription::where('provider_id', $reference)
            ->where('identifier', 'paymob')
            ->latest()
            ->first();

        if (! $subscription) {
            Log::info('Paymob webhook: no matching subscription.', ['reference' => $reference]);
            return response()->json(['received' => true]);
        }

        if (! $success || $pending || $error) {
            if (! $pending) {
                $subscription->update(['status' => 'failed']);
            }
            return response()->json(['received' => true]);
        }

        $org = Organization::find($subscription->organization_id);
        if (! $org) {
            return response()->json(['received' => true]);
        }

        $expiresAt = $subscription->period === Period::YEARLY
            ? Carbon::now()->addYear()
            : Carbon::now()->addMonth();

        $subscription->update([
            'status'     => 'active',
            'next_cycle' => $expiresAt,
        ]);

        $org->update([
            'subscription_tier'       => $subscription->type ?? SubscriptionTier::FREE,
            'subscription_expires_at' => $expiresAt,
        ]);

        Log::info('Paymob subscription activated.', [
            'organization_id' => $org->id,
            'tier'            => $org->subscription_tier,
            'reference'       => $reference,
        ]);

        return response()->json(['received' => true]);
    }

    /** Our special_reference is echoed back in the order or the payment-key extras. */
    private function extractReference(array $obj): ?string
    {
        return $obj['order']['merchant_order_id']
            ?? $obj['payment_key_claims']['extra']['reference']
            ?? null;
    }
}
