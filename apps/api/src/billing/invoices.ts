import type { Json } from "../integrations/meta/graph";

const WITHOUT_CENTS = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);
export function amountOf(cents: unknown, code: unknown): string {
  const currency = String(code ?? "usd").toUpperCase();
  const n = Number(cents ?? 0);
  return `${WITHOUT_CENTS.has(currency) ? n : (n / 100).toFixed(2)} ${currency}`;
}

/** One bill of the platform, as Stripe keeps it. */
export const invoiceOf = (i: Json) => ({
  id: String(i.id), number: (i.number as string | null) ?? null, date: i.created ? new Date(Number(i.created) * 1000).toISOString() : null, amount: amountOf(i.total ?? i.amount_paid ?? i.amount_due, i.currency),
  status: String(i.status ?? ""), hosted: (i.hosted_invoice_url as string | null) ?? null, pdf: (i.invoice_pdf as string | null) ?? null,
});
