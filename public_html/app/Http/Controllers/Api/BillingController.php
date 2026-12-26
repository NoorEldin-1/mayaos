<?php

namespace App\Http\Controllers\Api;

use App\Enums\Period;
use App\Enums\SubscriptionTier;
use App\Http\Controllers\Controller;
use App\Models\Organization;
use App\Models\Subscription;
use App\Services\PaymobService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Stripe\Checkout\Session as StripeCheckoutSession;
use Stripe\StripeClient;

class BillingController extends Controller
{
    public function index(): JsonResponse
    {
        $org          = $this->currentOrg();
        $subscription = Subscription::where('organization_id', $org->id)->latest()->first();

        return response()->json([
            'organization'  => $org->only(['id', 'name', 'subscription_tier', 'subscription_expires_at']),
            'subscription'  => $subscription,
            'plans'         => config('billing.plans', []),
        ]);
    }

    public function subscribe(Request $request): JsonResponse
    {
        $data = $request->validate([
            'plan'        => ['required', 'string', 'in:STANDARD,PRO,TEAM,ULTIMATE'],
            'period'      => ['required', 'in:monthly,yearly'],
            'gateway'     => ['nullable', 'in:stripe,paymob'],
            'success_url' => ['nullable', 'string'],
            'cancel_url'  => ['nullable', 'string'],
        ]);

        $org   = $this->currentOrg();
        $plans = config('billing.plans', []);
        $plan  = $plans[$data['plan']] ?? null;

        if (! $plan) {
            return response()->json(['error' => 'Plan not found.'], 422);
        }

        // Route to the chosen payment gateway (defaults to Stripe for back-compat).
        return ($data['gateway'] ?? 'stripe') === 'paymob'
            ? $this->subscribeViaPaymob($org, $plan, $data)
            : $this->subscribeViaStripe($org, $plan, $data);
    }

    private function subscribeViaStripe(Organization $org, array $plan, array $data): JsonResponse
    {
        $priceId = $data['period'] === 'yearly'
            ? ($plan['price_yearly']  ?? null)
            : ($plan['price_monthly'] ?? null);

        if (! $priceId) {
            return response()->json(['error' => 'Stripe price ID not configured.'], 422);
        }

        $secret = config('services.stripe.secret') ?: env('STRIPE_SECRET');
        if (! $secret) {
            return response()->json(['error' => 'Stripe is not configured.'], 422);
        }

        try {
            // Create or reuse the Stripe customer via Cashier's Billable trait.
            if (! $org->hasStripeId()) {
                $org->createAsStripeCustomer();
            }

            $stripe  = new StripeClient($secret);
            $session = $stripe->checkout->sessions->create([
                'mode'                 => 'subscription',
                'customer'             => $org->stripe_id,
                'line_items'           => [['price' => $priceId, 'quantity' => 1]],
                'success_url'          => $data['success_url'] ?? config('app.url') . '/billing?success=1',
                'cancel_url'           => $data['cancel_url']  ?? config('app.url') . '/billing',
                'allow_promotion_codes'=> true,
                'metadata'             => [
                    'organization_id' => $org->id,
                    'plan'            => $data['plan'],
                    'period'          => $data['period'],
                ],
            ]);

            return response()->json(['checkout_url' => $session->url]);
        } catch (\Throwable $e) {
            report($e);
            return response()->json(['error' => $e->getMessage()], 422);
        }
    }

    /**
     * Paymob is a one-off charge (no native recurring), so we create a PENDING
     * subscription keyed by a unique reference and activate it from the webhook.
     */
    private function subscribeViaPaymob(Organization $org, array $plan, array $data): JsonResponse
    {
        $paymob = app(PaymobService::class);

        if (! $paymob->configured()) {
            return response()->json(['error' => 'Paymob is not configured.'], 422);
        }

        $amount = $data['period'] === 'yearly'
            ? ($plan['amount_yearly']  ?? null)
            : ($plan['amount_monthly'] ?? null);

        if (! $amount) {
            return response()->json(['error' => 'Paymob amount not configured for this plan.'], 422);
        }

        // Unique reference linking the Paymob transaction back to our pending row.
        $reference = 'paymob_' . $org->id . '_' . Str::lower(Str::random(20));
        $period    = $data['period'] === 'yearly' ? Period::YEARLY : Period::MONTHLY;

        // Record intent up front; the webhook flips status to active on success.
        $subscription = Subscription::create([
            'organization_id' => $org->id,
            'identifier'      => 'paymob',
            'type'            => SubscriptionTier::from($data['plan']),
            'period'          => $period,
            'provider_id'     => $reference,
            'status'          => 'pending',
        ]);

        try {
            $user  = request()->user();
            $name  = trim((string) ($user?->name ?? $org->name));
            $parts = explode(' ', $name, 2);

            $checkoutUrl = $paymob->createCheckout(
                amountCents: (int) round(((float) $amount) * 100),
                itemName: 'Kha Marketing ' . $data['plan'] . ' (' . $data['period'] . ')',
                specialReference: $reference,
                billing: [
                    'first_name'   => $parts[0] ?: 'Kha Marketing',
                    'last_name'    => $parts[1] ?? 'User',
                    'email'        => $user?->email ?? 'billing@kha-marketing.maya-os.com',
                    'phone_number' => $user?->phone ?? 'NA',
                ],
                extras: [
                    'organization_id' => $org->id,
                    'plan'            => $data['plan'],
                    'period'          => $data['period'],
                    'reference'       => $reference,
                ],
                redirectionUrl: $data['success_url'] ?? config('app.url') . '/billing?paymob=1',
                notificationUrl: config('app.url') . '/paymob/webhook',
            );

            return response()->json(['checkout_url' => $checkoutUrl]);
        } catch (\Throwable $e) {
            report($e);
            $subscription->update(['status' => 'failed']);
            return response()->json(['error' => $e->getMessage()], 422);
        }
    }

    public function portal(): RedirectResponse|JsonResponse
    {
        $org = $this->currentOrg();

        if (! $org->hasStripeId()) {
            return response()->json(['error' => 'No active subscription to manage.'], 422);
        }

        try {
            return $org->redirectToBillingPortal(config('app.url') . '/billing');
        } catch (\Throwable $e) {
            report($e);
            return response()->json(['error' => $e->getMessage()], 422);
        }
    }

    public function cancel(): JsonResponse
    {
        $org = $this->currentOrg();

        $subscription = Subscription::where('organization_id', $org->id)
            ->whereNotNull('provider_id')
            ->latest()
            ->first();

        if (! $subscription || ! $subscription->provider_id) {
            return response()->json(['error' => 'No active Stripe subscription found.'], 422);
        }

        $secret = config('services.stripe.secret') ?: env('STRIPE_SECRET');
        if (! $secret) {
            return response()->json(['error' => 'Stripe is not configured.'], 422);
        }

        try {
            $stripe = new StripeClient($secret);
            $stripe->subscriptions->update($subscription->provider_id, [
                'cancel_at_period_end' => true,
            ]);

            $subscription->update(['canceling' => true]);

            return response()->json(['message' => 'Subscription will end at the end of the current billing period.']);
        } catch (\Throwable $e) {
            report($e);
            return response()->json(['error' => $e->getMessage()], 422);
        }
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }
}
