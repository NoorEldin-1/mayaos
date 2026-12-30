/** The one calculation of a bill, on the server and in the form while somebody writes it. */
export const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

export interface BillLine { description?: string; quantity: number; unit_price: number; discount?: number | null }
export interface Terms { tax_rate?: number | null; tax_inclusive?: boolean | null; discount_type?: string | null; discount_value?: number | null }

/**
 * Every line loses its own discount first, and the discount of the whole bill comes off before the tax. When the prices
 * already hold the tax, it is taken out of each line, and the discount of the bill does not change it.
 */
export function costOf(items: BillLine[], { tax_rate, tax_inclusive, discount_type, discount_value }: Terms) {
  const rate = Number(tax_rate ?? 0);
  const inside = Boolean(tax_inclusive) && rate > 0;
  let subtotal = 0;
  let within = 0;
  const line_items = items.map((i) => {
    const full = Number(i.quantity) * Number(i.unit_price);
    const discount = Math.min(Math.max(0, Number(i.discount ?? 0)), full);
    const line = full - discount;
    const net = inside ? line / (1 + rate / 100) : line;
    const tax = inside ? line - net : (net * rate) / 100;
    subtotal += net;
    within += round2(tax);
    return { description: i.description ?? "", quantity: Number(i.quantity), unit_price: Number(i.unit_price), discount: round2(discount), net: round2(net), tax_rate: rate, tax: round2(tax), gross: round2(net + tax) };
  });
  const value = Math.max(0, Number(discount_value ?? 0));
  const discount = Math.min(subtotal, discount_type === "percent" ? (subtotal * value) / 100 : value);
  const tax = inside ? within : ((subtotal - discount) * rate) / 100;
  return { line_items, subtotal: round2(subtotal), discount: round2(discount), tax: round2(tax), tax_breakdown: round2(tax) > 0 ? [{ rate, amount: round2(tax) }] : [], total: round2(subtotal - discount + tax) };
}
