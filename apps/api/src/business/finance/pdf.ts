import { join } from "path";
import bidiFactory from "bidi-js";
import PDFDocument from "pdfkit";

const FONTS = join(__dirname, "../../../assets/fonts");
const bidi = bidiFactory();
const [WIDTH, HEIGHT, EDGE] = [595.28, 841.89, 44];
const [INK, SOFT, LINE] = ["#141414", "#6b6b6b", "#dcdcdc"];
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

export interface PaperData {
  arabic: boolean;
  business: { name: string; address: string | null };
  number: number;
  state: string;
  customer: { name: string; email: string | null; phone: string | null };
  issued: string;
  due: string;
  reference: string | null;
  terms: string | null;
  lines: { description: string; quantity: number; unit_price: number; discount: number; tax: number; gross: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  left: number;
  credited: number;
  currency: string;
  payments: { on: string; method: string; amount: number }[];
  notes: string | null;
  qr: Buffer;
}

const WORDS = {
  invoice: ["INVOICE", "فاتورة"], to: ["Billed to", "فاتورة إلى"], issued: ["Issue date", "تاريخ الإصدار"], due: ["Due date", "تاريخ الاستحقاق"], reference: ["Reference", "المرجع"], terms: ["Terms", "شروط الدفع"], description: ["Description", "الوصف"], quantity: ["Qty", "الكمية"],
  price: ["Unit", "السعر"], discount: ["Discount", "الخصم"], tax: ["Tax", "الضريبة"], amount: ["Amount", "المبلغ"], subtotal: ["Subtotal", "المجموع"], total: ["Total", "الإجمالي"], paid: ["Paid", "المدفوع"], left: ["Balance due", "المتبقي"], credited: ["Refunded", "المسترد"],
  payments: ["Payment history", "سجل الدفعات"], notes: ["Notes", "ملاحظات"], thanks: ["Thank you for your business", "شكرًا لتعاملكم معنا"],
  draft: ["Draft", "مسودة"], send_failed: ["Draft", "مسودة"], sent: ["Sent", "مرسلة"], overdue: ["Overdue", "متأخرة"], state_paid: ["Paid", "مدفوعة"], partially_refunded: ["Partly refunded", "مستردة جزئيًا"], refunded: ["Refunded", "مستردة"], cancelled: ["Cancelled", "ملغاة"],
  cash: ["Cash", "نقدي"], bank: ["Bank transfer", "تحويل بنكي"], card: ["Card", "بطاقة"], wallet: ["Mobile wallet", "محفظة إلكترونية"], cheque: ["Cheque", "شيك"], online: ["Online", "عبر الإنترنت"], other: ["Other", "أخرى"],
} as const;

/** The pieces of a line in the order the eye meets them from the left. The font joins the letters of each Arabic word itself. */
export function visual(text: string, rtl: boolean): string[] {
  const { levels } = bidi.getEmbeddingLevels(text, rtl ? "rtl" : "ltr");
  const runs: { level: number; text: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = runs.at(-1);
    if (last && last.level === levels[i]) last.text += text[i];
    else runs.push({ level: levels[i], text: text[i] });
  }
  for (let level = Math.max(0, ...runs.map((r) => r.level)); level > 0; level--) {
    for (let i = 0; i < runs.length; i++) {
      let end = i;
      while (end < runs.length && runs[end].level >= level) end++;
      if (end > i) runs.splice(i, end - i, ...runs.slice(i, end).reverse());
      i = Math.max(i, end);
    }
  }
  return runs.flatMap((r) => {
    const pieces = r.text.split(/(\s+)/).filter(Boolean);
    if (r.level % 2 === 0) return pieces;
    // A bracket opens the other way here, and what has no Arabic letter is not turned round by the font.
    return pieces.reverse().map((p) => {
      const turned = [...p].map((c) => bidi.getMirroredCharacter(c) ?? c);
      return RTL.test(p) ? turned.join("") : turned.reverse().join("");
    });
  });
}

/** Words that people wrote keep the direction of their first letter, whatever language the paper is in. */
export const startsRight = (text: string, usual: boolean): boolean => {
  const first = /\p{L}/u.exec(text)?.[0];
  return first ? RTL.test(first) : usual;
};

type Align = "start" | "end";
interface Style { size?: number; bold?: boolean; color?: string; align?: Align; /** Numbers and codes read from the left in every language. */ ltr?: boolean }

/** One invoice on A4 sheets, in the direction of its language. */
export function invoicePdf(d: PaperData): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, info: { Title: `${d.arabic ? "فاتورة" : "Invoice"} ${d.number}`, Author: d.business.name } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => doc.on("data", (c: Buffer) => chunks.push(c)).on("end", () => resolve(Buffer.concat(chunks))).on("error", reject));
  doc.registerFont("plain", join(FONTS, "IBMPlexSansArabic-Regular.ttf")).registerFont("bold", join(FONTS, "IBMPlexSansArabic-Bold.ttf"));
  const t = (key: keyof typeof WORDS): string => WORDS[key][d.arabic ? 1 : 0];
  const cash = (n: number): string => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const inside = WIDTH - 2 * EDGE;

  const pick = ({ size = 10, bold, color = INK }: Style) => doc.font(bold ? "bold" : "plain").fontSize(size).fillColor(color);
  /** Signs the font does not have would be drawn as empty boxes. */
  const clean = (text: string): string => {
    const font = (doc as unknown as { _font: { font: { hasGlyphForCodePoint(c: number): boolean } } })._font.font;
    return [...text].filter((c) => /\s/.test(c) || font.hasGlyphForCodePoint(c.codePointAt(0)!)).join("");
  };
  const wrap = (text: string, width: number): string[] =>
    text.split(/\r?\n/).flatMap((paragraph) => {
      const lines: string[] = [];
      let line = "";
      for (let word of paragraph.trim().split(/\s+/)) {
        if (line && doc.widthOfString(`${line} ${word}`) > width) {
          lines.push(line);
          line = "";
        }
        // One word longer than its place is broken where it must be.
        while (doc.widthOfString(word) > width && word.length > 1) {
          let n = word.length - 1;
          while (n > 1 && doc.widthOfString(word.slice(0, n)) > width) n--;
          lines.push(word.slice(0, n));
          word = word.slice(n);
        }
        line = line ? `${line} ${word}` : word;
      }
      return [...lines, line];
    });
  const step = (size: number): number => size * 1.55;
  /** Writes in a box measured from the side the language starts at, and says how high it became. */
  const write = (text: string, from: number, y: number, width: number, style: Style = {}): number => {
    const { size = 10, align = "start", ltr } = style;
    pick(style);
    const lines = wrap(clean(text), width);
    const left = d.arabic ? WIDTH - EDGE - from - width : EDGE + from;
    const toRight = (align === "end") !== d.arabic;
    lines.forEach((line, n) => {
      const pieces = visual(line, !ltr && startsRight(line, d.arabic));
      const widths = pieces.map((p) => doc.widthOfString(p));
      let x = toRight ? left + width - widths.reduce((a, b) => a + b, 0) : left;
      pieces.forEach((p, i) => {
        if (p.trim()) doc.text(p, x, y + n * step(size), { lineBreak: false });
        x += widths[i];
      });
    });
    return lines.length * step(size);
  };
  const height = (text: string, width: number, style: Style = {}): number => {
    pick(style);
    return wrap(clean(text), width).length * step(style.size ?? 10);
  };
  const rule = (y: number, from = 0, width = inside, color = LINE, thick = 0.7) => {
    const x = d.arabic ? WIDTH - EDGE - from - width : EDGE + from;
    doc.moveTo(x, y).lineTo(x + width, y).lineWidth(thick).strokeColor(color).stroke();
  };
  const bottom = HEIGHT - 70;
  let y = EDGE;
  const room = (needed: number, again?: () => void) => {
    if (y + needed <= bottom) return;
    doc.addPage();
    y = EDGE;
    again?.();
  };

  // Who sends it, and which paper this is.
  const side = 190;
  let a = y + write(d.business.name, 0, y, inside - side - 20, { size: 20, bold: true });
  if (d.business.address) a += write(d.business.address, 0, a + 2, inside - side - 20, { size: 9.5, color: SOFT });
  let b = y + write(t("invoice"), inside - side, y, side, { size: 16, bold: true, align: "end" });
  b += write(`#${d.number}`, inside - side, b, side, { size: 11, color: SOFT, align: "end", ltr: true });
  b += write(t(d.state === "paid" ? "state_paid" : (d.state as "sent")), inside - side, b, side, { size: 10, bold: true, align: "end" });
  y = Math.max(a, b) + 22;

  const about: [string, string, boolean][] = [[t("issued"), d.issued, true], [t("due"), d.due, true], ...(d.reference ? [[t("reference"), d.reference, false] as [string, string, boolean]] : []), ...(d.terms ? [[t("terms"), d.terms, false] as [string, string, boolean]] : [])];
  a = y + write(t("to"), 0, y, inside - side - 20, { size: 9, color: SOFT });
  a += write(d.customer.name, 0, a, inside - side - 20, { size: 11.5, bold: true });
  for (const line of [d.customer.email, d.customer.phone]) if (line) a += write(line, 0, a, inside - side - 20, { size: 9.5, color: SOFT, ltr: true });
  b = y;
  for (const [name, value, ltr] of about) b += Math.max(write(name, inside - side, b, 85, { size: 9, color: SOFT }), write(value, inside - side + 85, b, side - 85, { size: 9.5, align: "end", ltr }));
  y = Math.max(a, b) + 20;

  const columns: [keyof typeof WORDS, number][] = [["description", inside - 330], ["quantity", 45], ["price", 75], ["discount", 60], ["tax", 65], ["amount", 85]];
  const at = columns.map((_, i) => columns.slice(0, i).reduce((s, c) => s + c[1], 0));
  const head = () => {
    columns.forEach(([key, width], i) => write(t(key), at[i], y, width - (i ? 0 : 10), { size: 8.5, color: SOFT, align: i ? "end" : "start" }));
    y += 18;
    rule(y, 0, inside, INK, 0.9);
    y += 7;
  };
  room(80);
  head();
  for (const l of d.lines) {
    const tall = height(l.description, columns[0][1] - 10);
    room(tall + 12, head);
    write(l.description, 0, y, columns[0][1] - 10);
    [String(Number(l.quantity.toFixed(2))), cash(l.unit_price), l.discount > 0 ? cash(l.discount) : "—", l.tax > 0 ? cash(l.tax) : "—", cash(l.gross)].forEach((v, i) => write(v, at[i + 1], y, columns[i + 1][1], { align: "end", ltr: true, size: 9.5 }));
    y += tall + 5;
    rule(y);
    y += 7;
  }

  const sums: [string, string, boolean][] = [[t("subtotal"), cash(d.subtotal), false]];
  if (d.discount > 0) sums.push([t("discount"), `-${cash(d.discount)}`, false]);
  if (d.tax > 0) sums.push([t("tax"), cash(d.tax), false]);
  sums.push([t("total"), `${cash(d.total)} ${d.currency}`, true]);
  if (d.paid > 0) sums.push([t("paid"), `-${cash(d.paid)}`, false], [t("left"), `${cash(d.left)} ${d.currency}`, false]);
  if (d.credited > 0) sums.push([t("credited"), cash(d.credited), false]);
  const wide = 240;
  room(sums.length * 20 + 24);
  y += 8;
  for (const [name, value, strong] of sums) {
    if (strong) rule(y - 1, inside - wide, wide, INK, 0.9);
    if (strong) y += 5;
    const size = strong ? 13 : 10;
    write(name, inside - wide, y, 90, { size, bold: strong, color: strong ? INK : SOFT });
    write(value, inside - wide + 90, y, wide - 90, { size, bold: strong, align: "end", ltr: true });
    y += step(size) + 3;
  }

  if (d.payments.length) {
    room(50);
    y += 14;
    y += write(t("payments"), 0, y, inside, { size: 9, color: SOFT }) + 3;
    for (const p of d.payments) {
      room(22);
      write(p.on, 0, y, 90, { size: 9.5, ltr: true });
      write(p.method in WORDS ? t(p.method as "cash") : p.method, 95, y, 160, { size: 9.5 });
      write(cash(p.amount), inside - 100, y, 100, { size: 9.5, align: "end", ltr: true });
      y += 17;
      rule(y);
      y += 4;
    }
  }

  room(110);
  y += 18;
  const box = 84;
  doc.image(d.qr, d.arabic ? EDGE : WIDTH - EDGE - box, y, { width: box });
  if (d.notes) {
    let line = y + write(t("notes"), 0, y, inside - box - 30, { size: 9, color: SOFT });
    pick({ size: 9.5 });
    for (const text of wrap(clean(d.notes), inside - box - 30)) {
      if (line + 16 > bottom) {
        doc.addPage();
        line = EDGE;
      }
      line += write(text, 0, line, inside - box - 30, { size: 9.5 });
    }
  }

  const { count } = doc.bufferedPageRange();
  for (let n = 0; n < count; n++) {
    doc.switchToPage(n);
    rule(HEIGHT - 48);
    write(`${t("thanks")} — ${d.business.name}`, 0, HEIGHT - 40, inside - 60, { size: 8.5, color: SOFT });
    write(`${n + 1} / ${count}`, inside - 60, HEIGHT - 40, 60, { size: 8.5, color: SOFT, align: "end", ltr: true });
  }
  doc.end();
  return done;
}
