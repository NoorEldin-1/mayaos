<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * Paymob (Egypt) integration using the modern Intention / Unified Checkout API.
 *
 * Flow:
 *   1. POST {base}/v1/intention/  with the Secret Key  -> returns a client_secret
 *   2. Redirect the buyer to {base}/unifiedcheckout/?publicKey=..&clientSecret=..
 *   3. Paymob POSTs a transaction callback to our notification_url; we verify the
 *      HMAC-SHA512 signature before trusting it.
 *
 * Unlike Stripe, Paymob does not manage recurring subscriptions for us — each
 * intention is a one-off charge. The caller is responsible for extending the
 * organization's subscription_expires_at by the billing period on success.
 */
class PaymobService
{
    public function configured(): bool
    {
        return ! empty($this->secretKey())
            && ! empty($this->publicKey())
            && ! empty(config('services.paymob.integration_ids'));
    }

    /**
     * Create a payment intention and return the hosted Unified Checkout URL.
     *
     * @param  int     $amountCents       Amount in the smallest currency unit.
     * @param  string  $specialReference  Our unique reference (matched back in the webhook).
     * @param  array   $billing           ['first_name','last_name','email','phone_number'].
     * @param  array   $extras            Arbitrary metadata echoed back by Paymob.
     */
    public function createCheckout(
        int $amountCents,
        string $itemName,
        string $specialReference,
        array $billing,
        array $extras,
        string $redirectionUrl,
        string $notificationUrl,
    ): string {
        if (! $this->configured()) {
            throw new RuntimeException('Paymob is not configured.');
        }

        $payload = [
            'amount'           => $amountCents,
            'currency'         => config('services.paymob.currency', 'EGP'),
            'payment_methods'  => $this->integrationIds(),
            'items'            => [[
                'name'        => $itemName,
                'amount'      => $amountCents,
                'description' => $itemName,
                'quantity'    => 1,
            ]],
            'billing_data'     => $this->billingData($billing),
            'customer'         => [
                'first_name' => $billing['first_name'] ?? 'NA',
                'last_name'  => $billing['last_name']  ?? 'NA',
                'email'      => $billing['email']      ?? 'na@example.com',
            ],
            'extras'           => $extras,
            'special_reference'=> $specialReference,
            'redirection_url'  => $redirectionUrl,
            'notification_url' => $notificationUrl,
        ];

        $response = Http::withHeaders([
                'Authorization' => 'Token ' . $this->secretKey(),
                'Content-Type'  => 'application/json',
            ])
            ->post($this->baseUrl() . '/v1/intention/', $payload);

        if ($response->failed()) {
            Log::warning('Paymob intention creation failed', [
                'status' => $response->status(),
                'body'   => $response->body(),
            ]);
            throw new RuntimeException(
                'Paymob: ' . ($response->json('detail') ?? $response->json('message') ?? 'Could not create payment intention.')
            );
        }

        $clientSecret = $response->json('client_secret');
        if (! $clientSecret) {
            throw new RuntimeException('Paymob did not return a client secret.');
        }

        return $this->baseUrl()
            . '/unifiedcheckout/?publicKey=' . urlencode($this->publicKey())
            . '&clientSecret=' . urlencode($clientSecret);
    }

    /**
     * Verify the HMAC-SHA512 signature on a Paymob transaction callback.
     *
     * Paymob concatenates a fixed, lexicographically-ordered set of fields from
     * the transaction object and signs them with the merchant HMAC secret.
     */
    public function verifyHmac(array $obj, string $receivedHmac): bool
    {
        $secret = config('services.paymob.hmac_secret');
        if (empty($secret) || $receivedHmac === '') {
            return false;
        }

        $concat = '';
        foreach (self::HMAC_FIELDS as $path) {
            $concat .= $this->dotGet($obj, $path);
        }

        $expected = hash_hmac('sha512', $concat, $secret);

        return hash_equals($expected, strtolower($receivedHmac));
    }

    /** Ordered fields Paymob uses to build the transaction-callback HMAC. */
    private const HMAC_FIELDS = [
        'amount_cents',
        'created_at',
        'currency',
        'error_occured',
        'has_parent_transaction',
        'id',
        'integration_id',
        'is_3d_secure',
        'is_auth',
        'is_capture',
        'is_refunded',
        'is_standalone_payment',
        'is_voided',
        'order.id',
        'owner',
        'pending',
        'source_data.pan',
        'source_data.sub_type',
        'source_data.type',
        'success',
    ];

    /** Read a dotted path from a nested array, casting booleans to "true"/"false". */
    private function dotGet(array $data, string $path): string
    {
        $value = $data;
        foreach (explode('.', $path) as $segment) {
            $value = is_array($value) ? ($value[$segment] ?? null) : null;
        }

        if (is_bool($value)) {
            return $value ? 'true' : 'false';
        }

        return (string) ($value ?? '');
    }

    /** Paymob requires every billing field present; unknowns are sent as "NA". */
    private function billingData(array $billing): array
    {
        return [
            'first_name'   => $billing['first_name']   ?? 'NA',
            'last_name'    => $billing['last_name']    ?? 'NA',
            'email'        => $billing['email']        ?? 'na@example.com',
            'phone_number' => $billing['phone_number'] ?? 'NA',
            'apartment'    => 'NA',
            'floor'        => 'NA',
            'street'       => 'NA',
            'building'     => 'NA',
            'shipping_method' => 'NA',
            'postal_code'  => 'NA',
            'city'         => 'NA',
            'state'        => 'NA',
            'country'      => 'NA',
        ];
    }

    /** @return array<int|string> Integration IDs (ints) for payment_methods. */
    private function integrationIds(): array
    {
        return array_map(
            fn ($id) => is_numeric($id) ? (int) $id : $id,
            (array) config('services.paymob.integration_ids', [])
        );
    }

    private function secretKey(): string
    {
        return (string) config('services.paymob.secret_key', '');
    }

    private function publicKey(): string
    {
        return (string) config('services.paymob.public_key', '');
    }

    private function baseUrl(): string
    {
        return rtrim((string) config('services.paymob.base_url', 'https://accept.paymob.com'), '/');
    }
}
