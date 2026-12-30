import { type Line, readyExtras, type Shelf, type Shortage, unitsOf } from "./shelf";

/** 1,250 and 12.50: a round price without its zeros. */
export const amountOf = (n: number): string => n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
export const isArabic = (text: string | null | undefined): boolean => /[\u0600-\u06ff]/.test(text ?? "");

export interface Buyer { name?: string | null; phone?: string | null; address?: string | null; customerId?: string | null; /** Their name in our books, which may not be the name on the parcel. */ crmName?: string | null }
export interface Totals { tax: number; total: number; rate: number; currency: string }

/** Everything the system itself says about an order, in the language the customer writes in. The AI writes none of these figures. */
export class OrderWords {
  constructor(private readonly ar: boolean) {}
  private readonly say = (en: string, ar: string): string => (this.ar ? ar : en);

  summary(shelf: Shelf, lines: Line[], buyer: Buyer, { tax, total, rate, currency }: Totals, again = false): string {
    const { say } = this;
    const price = (n: number) => `${amountOf(n)} ${currency}`;
    const rows = lines.filter((l) => l.status === "ok").flatMap((l) => [
      `• ${shelf.nameOf(l, this.ar)} × ${l.qty} — ${price(l.unitPrice ?? 0)}`,
      // Free is a decision, 0.00 looks like a mistake.
      ...readyExtras(l).map((e) => `   + ${e.name}${e.text ? ` («${e.text}»)` : ""}${unitsOf(e, l.qty) > 1 ? ` × ${unitsOf(e, l.qty)}` : ""} — ${e.unitPrice ? price(e.unitPrice) : say("free", "مجاناً")}`),
    ]);
    return [
      again ? say("Just to be sure — here is the current order:", "للتأكيد — هذه تفاصيل طلبك الحالية:") : say("Here is your order:", "تفاصيل طلبك:"), ...rows,
      tax ? `${say("Tax", "الضريبة")} (${rate}%): ${price(tax)}` : "", `${say("Total", "الإجمالي")}: ${price(total)}`, `${say("Name", "الاسم")}: ${buyer.name ?? ""}`, `${say("Phone", "رقم الجوال")}: ${buyer.phone ?? ""}`,
      buyer.address ? `${say("Delivery address", "عنوان التوصيل")}: ${buyer.address}` : "",
    ].filter(Boolean).join("\n") + `\n\n${say('Shall I place this order? Reply "yes" to confirm, or tell me what to change.', 'هل أؤكد الطلب؟ اكتب "نعم" للتأكيد، أو أخبرني بما تريد تعديله.')}`;
  }

  placed = (number: string, total: number, currency: string): string => this.say(
    `Your order is confirmed ✅\nOrder number: ${number}\nTotal: ${amountOf(total)} ${currency}\nThank you! We'll be in touch soon.`,
    `تم تأكيد طلبك ✅\nرقم الطلب: ${number}\nالإجمالي: ${amountOf(total)} ${currency}\nشكراً لك! سنتواصل معك قريباً.`,
  );
  already = (number: string): string => this.say(`This order was already placed ✅ Order number: ${number}.`, `تم تسجيل هذا الطلب مسبقاً ✅ رقم الطلب: ${number}.`);
  failed = (): string => this.say("Sorry — I couldn't place the order just now. Our team has been notified and will follow up with you.", "عذراً — لم أتمكن من إتمام الطلب الآن. تم إشعار فريقنا وسيتواصل معك قريباً.");

  stock(short: Shortage[], dropped: string[] = []): string {
    const { say } = this;
    return [
      ...dropped.map((name) => say(`"${name}" is out of stock right now — I've removed it from the order.`, `«${name}» غير متوفر حالياً — تمت إزالته من الطلب.`)),
      ...short.map((s) => s.available <= 0 ? say(`"${s.name}" is out of stock right now.`, `«${s.name}» غير متوفر حالياً.`) : say(`Only ${s.available} × "${s.name}" available right now (you asked for ${s.qty}).`, `المتوفر حالياً من «${s.name}» هو ${s.available} فقط (طلبت ${s.qty}).`)),
      short.length ? say("Tell me if you would like to adjust the quantity or remove it from the order.", "أخبرني إذا رغبت بتعديل الكمية أو حذفه من الطلب.") : "",
    ].filter(Boolean).join("\n");
  }

  changed(gone: string[], repriced: string[]): string {
    const { say } = this;
    return [
      gone.length ? say(`No longer available and removed from the order: ${gone.join(", ")}.`, `للأسف لم يعد متوفراً: ${gone.join("، ")} — تمت إزالته من الطلب.`) : "",
      repriced.length ? say(`Prices were updated for: ${repriced.join(", ")}.`, `تم تحديث الأسعار: ${repriced.join("، ")}.`) : "",
    ].filter(Boolean).join("\n");
  }

  noPhoto = (name: string): string => this.say(`Sorry — there is no photo available for "${name}" right now. Happy to share its details or price instead.`, `عذراً — لا تتوفر صورة لـ «${name}» حالياً. أخبرني إذا رغبت بمعرفة مواصفاته أو سعره.`);
}
