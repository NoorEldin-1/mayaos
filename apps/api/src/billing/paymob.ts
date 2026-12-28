import { createHmac } from "crypto";
import { safeEqual } from "../common/crypto";
import { call, env, Json } from "../integrations/meta/graph";

/** Fields Paymob signs, in its order. */
const SIGNED = [
  "amount_cents", "created_at", "currency", "error_occured", "has_parent_transaction", "id", "integration_id", "is_3d_secure", "is_auth", "is_capture", "is_refunded",
  "is_standalone_payment", "is_voided", "order.id", "owner", "pending", "source_data.pan", "source_data.sub_type", "source_data.type", "success",
];
const base = (): string => (env("PAYMOB_BASE_URL") || "https://accept.paymob.com").replace(/\/+$/, "");
const methods = (): (number | string)[] => env("PAYMOB_INTEGRATION_IDS").split(",").map((v) => v.trim()).filter(Boolean).map((v) => (/^\d+$/.test(v) ? Number(v) : v));

export const currency = (): string => env("PAYMOB_CURRENCY") || "EGP";
export const configured = (): boolean => Boolean(env("PAYMOB_SECRET_KEY") && env("PAYMOB_PUBLIC_KEY") && methods().length);

export interface Checkout {
  cents: number;
  item: string;
  reference: string;
  person: { first_name: string; last_name: string; email: string };
  extras: Record<string, string>;
  returnTo: string;
  notify: string;
}

/** Address of the hosted payment page. */
export async function createCheckout({ cents, item, reference, person, extras, returnTo, notify }: Checkout): Promise<string> {
  const unknown = Object.fromEntries(["phone_number", "apartment", "floor", "street", "building", "shipping_method", "postal_code", "city", "state", "country"].map((k) => [k, "NA"]));
  const { ok, json } = await call(`${base()}/v1/intention/`, {
    method: "POST",
    headers: { Authorization: `Token ${env("PAYMOB_SECRET_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      amount: cents, currency: currency(), payment_methods: methods(), items: [{ name: item, amount: cents, description: item, quantity: 1 }],
      billing_data: { ...unknown, ...person }, customer: person, extras, special_reference: reference, redirection_url: returnTo, notification_url: notify,
    }),
  });
  if (!ok) throw new Error(`Paymob: ${json.detail ?? json.message ?? "Could not create payment intention."}`);
  if (!json.client_secret) throw new Error("Paymob did not return a client secret.");
  return `${base()}/unifiedcheckout/?${new URLSearchParams({ publicKey: env("PAYMOB_PUBLIC_KEY"), clientSecret: json.client_secret })}`;
}

export function signedByPaymob(transaction: Json, signature: string): boolean {
  const secret = env("PAYMOB_HMAC_SECRET");
  if (!secret || !signature) return false;
  const text = SIGNED.map((path) => path.split(".").reduce<any>((v, key) => v?.[key], transaction) ?? "").join(""); // eslint-disable-line @typescript-eslint/no-explicit-any
  return safeEqual(createHmac("sha512", secret).update(text).digest("hex"), signature.toLowerCase());
}
