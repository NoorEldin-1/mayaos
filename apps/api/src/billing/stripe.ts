import { createHmac } from "crypto";
import { safeEqual } from "../common/crypto";
import { bearer, call, env, getAs, Json, post } from "../integrations/meta/graph";

const TOLERANCE_SECONDS = 300;

export async function stripe(path: string, params: Record<string, string>): Promise<Json> {
  const { ok, status, json } = await post(`https://api.stripe.com/v1/${path}`, params, bearer(env("STRIPE_SECRET")));
  if (!ok) throw new Error(json.error?.message ?? `Stripe: HTTP ${status}`);
  return json;
}

/** Reads, or ends a subscription at once. */
export async function stripeRead(path: string, query: Record<string, string> = {}, method: "GET" | "DELETE" = "GET"): Promise<Json> {
  const url = `https://api.stripe.com/v1/${path}`;
  const { ok, status, json } = await (method === "GET" ? getAs(env("STRIPE_SECRET"), url, query) : call(url, { method, headers: bearer(env("STRIPE_SECRET")) }));
  if (!ok) throw new Error(json.error?.message ?? `Stripe: HTTP ${status}`);
  return json;
}

/** Header format: `t=<seconds>,v1=<signature>[,v1=<signature>]`. */
export function signedByStripe(raw: Buffer, header: string, secret: string): boolean {
  const parts = header.split(",").map((p) => p.split("=", 2));
  const time = parts.find(([k]) => k === "t")?.[1] ?? "";
  if (!(Math.abs(Date.now() / 1000 - Number(time || NaN)) <= TOLERANCE_SECONDS)) return false;
  const expected = createHmac("sha256", secret).update(`${time}.`).update(raw).digest("hex");
  return parts.some(([k, v]) => k === "v1" && safeEqual(expected, v ?? ""));
}
