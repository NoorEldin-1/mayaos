<?php

namespace App\Http\Controllers;

use App\Enums\Period;
use App\Enums\SubscriptionTier;
use App\Models\Organization;
use App\Models\Subscription;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Stripe\Exception\SignatureVerificationException;
use Stripe\Webhook;

class StripeWebhookController extends Controller
{
    public function handle(Request $request): JsonResponse
    {
        $secret = (string) (config('services.stripe.webhook_secret') ?: env('STRIPE_WEBHOOK_SECRET', ''));

        if ($secret === '') {
            Log::warning('Stripe webhook received but STRIPE_WEBHOOK_SECRET is not configured.');
            return response()->json(['error' => 'Webhook not configured.'], 503);
        }

        $payload   = $request->getContent();
        $signature = (string) $request->header('Stripe-Signature', '');

        try {
            $event = Webhook::constructEvent($payload, $signature, $secret);
        } catch (SignatureVerificationException $e) {
            return response()->json(['error' => 'Invalid signature.'], 400);
        } catch (\Throwable $e) {
            report($e);
            return response()->json(['error' => 'Webhook decode failure.'], 400);
        }

        match ($event->type) {
            'checkout.session.completed'         => $this->onCheckoutCompleted($event->data->object),
            'customer.subscription.updated',
            'customer.subscription.created'      => $this->onSubscriptionUpdated($event->data->object),
            'customer.subscription.deleted'      => $this->onSubscriptionDeleted($event->data->object),
            'invoice.paid'                       => $this->onInvoicePaid($event->data->object),
            default                              => null,
        };

        return response()->json(['received' => true]);
    }

    private function onCheckoutCompleted(object $session): void
    {
        $orgId = $session->metadata->organization_id ?? null;
        if (! $orgId) return;

        $org = Organization::find($orgId);
        if (! $org) return;

        // Persist the stripe customer id on the org if Cashier hasn't yet.
        if (! $org->stripe_id && isset($session->customer)) {
            $org->stripe_id = $session->customer;
            $org->save();
        }

        $tier   = $session->metadata->plan   ?? null;
        $period = $session->metadata->period ?? 'monthly';

        if ($tier && in_array($tier, ['STANDARD', 'PRO', 'TEAM', 'ULTIMATE'], true)) {
            Subscription::updateOrCreate(
                ['organization_id' => $org->id, 'provider_id' => $session->subscription ?? null],
                [
                    'identifier' => 'stripe',
                    'type'       => SubscriptionTier::from($tier),
                    'period'     => $period === 'yearly' ? Period::YEARLY : Period::MONTHLY,
                    'status'     => 'active',
                ]
            );

            $org->update([
                'subscription_tier'       => SubscriptionTier::from($tier),
                'subscription_expires_at' => null, // recurring — no fixed end while active
            ]);
        }
    }

    private function onSubscriptionUpdated(object $subscription): void
    {
        $stripeCustomerId = $subscription->customer ?? null;
        if (! $stripeCustomerId) return;

        $org = Organization::where('stripe_id', $stripeCustomerId)->first();
        if (! $org) return;

        $local = Subscription::where('organization_id', $org->id)
            ->where('provider_id', $subscription->id)
            ->first();

        if ($local) {
            $local->update([
                'status'     => $subscription->status,
                'canceling'  => (bool) ($subscription->cancel_at_period_end ?? false),
                'next_cycle' => isset($subscription->current_period_end)
                    ? \Illuminate\Support\Carbon::createFromTimestamp($subscription->current_period_end)
                    : null,
            ]);
        }

        // Mirror cancel-at-period-end on the org snapshot.
        if (($subscription->cancel_at_period_end ?? false) && isset($subscription->current_period_end)) {
            $org->update([
                'subscription_expires_at' => \Illuminate\Support\Carbon::createFromTimestamp($subscription->current_period_end),
            ]);
        }
    }

    private function onSubscriptionDeleted(object $subscription): void
    {
        $stripeCustomerId = $subscription->customer ?? null;
        if (! $stripeCustomerId) return;

        $org = Organization::where('stripe_id', $stripeCustomerId)->first();
        if (! $org) return;

        Subscription::where('organization_id', $org->id)
            ->where('provider_id', $subscription->id)
            ->update(['status' => 'cancelled']);

        $org->update([
            'subscription_tier'       => SubscriptionTier::FREE,
            'subscription_expires_at' => now(),
        ]);
    }

    private function onInvoicePaid(object $invoice): void
    {
        // Optional: handle recurring renewals here (extend expiry, top up credits, etc.).
        // No-op for now — subscription.updated covers status transitions.
    }
}
