'use client';

/** The words of orders, and the small marks that say where one stands. */
import { Badge, Option, Row, Tone, useWords } from '../../kit';

export const GOODS = ['new', 'picking', 'packing', 'packed', 'shipped', 'delivered'];
export const WORK = ['requested', 'scheduled', 'in_progress', 'completed'];
export const STATUS: readonly Option[] = [
    ['new', ['New', 'جديد']], ['picking', ['Being picked', 'قيد التجميع']], ['packing', ['Being packed', 'قيد التغليف']], ['packed', ['Packed', 'مغلّف']], ['shipped', ['Shipped', 'تم الشحن']], ['delivered', ['Delivered', 'تم التسليم']],
    ['requested', ['Requested', 'مطلوب']], ['scheduled', ['Scheduled', 'محدد الموعد']], ['in_progress', ['In progress', 'قيد التنفيذ']], ['completed', ['Completed', 'مكتمل']], ['cancelled', ['Cancelled', 'ملغي']],
];
export const PAYMENT: readonly Option[] = [['unpaid', ['Unpaid', 'غير مدفوع']], ['link_sent', ['Payment link sent', 'أُرسل رابط الدفع']], ['partial', ['Partly paid', 'مدفوع جزئيًا']], ['paid', ['Paid', 'مدفوع']], ['refunded', ['Refunded', 'مسترد']]];
export const METHOD: readonly Option[] = [['', ['Not set', 'غير محددة']], ['cash', ['Cash', 'نقدًا']], ['card', ['Card', 'بطاقة']], ['bank_transfer', ['Bank transfer', 'تحويل بنكي']], ['cod', ['Cash on delivery', 'الدفع عند الاستلام']], ['online', ['Online', 'أونلاين']]];
export const STAGE: readonly Option[] = [['picking', ['Picking', 'التجميع']], ['packing', ['Packing', 'التغليف']], ['shipping', ['Shipping', 'الشحن']], ['delivery', ['Delivery', 'التسليم']], ['service', ['Service jobs', 'أعمال الخدمات']]];
export const KIND: readonly Option[] = [['physical', ['Physical', 'مادي']], ['digital', ['Digital', 'رقمي']], ['service', ['Service', 'خدمة']]];
export const VIA: readonly Option[] = [['manual', ['By hand', 'يدويًا']], ['claim', ['By taking it', 'بالاستلام']], ['scan', ['By scan', 'بالمسح']], ['auto', ['By itself', 'تلقائيًا']], ['override', ['Manager override', 'بتجاوز المدير']], ['system', ['System', 'النظام']]];
export const ENTRY: readonly Option[] = [['status', ['Status', 'الحالة']], ['payment', ['Payment', 'الدفع']], ['invoice', ['Invoice', 'الفاتورة']], ['claim', ['Stage taken', 'استلام مرحلة']], ['release', ['Stage given back', 'ترك مرحلة']], ['parcel', ['Labels', 'الملصقات']], ['scan', ['Parcel scanned', 'مسح طرد']], ['job', ['Job', 'عمل خدمة']], ['note', ['Change', 'تعديل']]];

const TONE: Record<string, Tone> = { new: 'neutral', requested: 'neutral', packed: 'info', shipped: 'info', scheduled: 'info', delivered: 'good', completed: 'good', cancelled: 'bad' };
const PAID: Record<string, Tone> = { paid: 'good', partial: 'warn', link_sent: 'info', refunded: 'bad' };
export function StatusBadge({ value }: { value: string }) {
    const { label } = useWords();
    return <Badge tone={TONE[value] ?? 'warn'}>{label(STATUS, value)}</Badge>;
}
export function PaymentBadge({ value }: { value: string }) {
    const { label } = useWords();
    return <Badge tone={PAID[value] ?? 'neutral'}>{label(PAYMENT, value)}</Badge>;
}

/** Cents, rounded on each line as the server does, or the lines would not add up to the total. */
export const cents = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** The words the server writes in the history, in the language of the reader. */
export function useNotes() {
    const { tr, label } = useWords();
    return (e: Row): string => {
        const text = String(e.note ?? '');
        const jump = / → /.test(text);
        if (e.entryType === 'claim' || e.entryType === 'release') return label(STAGE, text);
        if (e.entryType === 'payment' && jump) { const [states, bill] = text.split(' · '); return `${states.split(' → ').map((s) => label(PAYMENT, s)).join(' → ')}${bill ? ` · ${bill}` : ''}`; }
        if (e.entryType === 'job') { const at = text.lastIndexOf(': '); const rest = text.slice(at + 2); return `${text.slice(0, at)}: ${/ → /.test(rest) ? rest.split(' → ').map((s) => label(STATUS, s)).join(' → ') : tr('person or time changed', 'تغيّر الشخص أو الموعد')}`; }
        const known: [RegExp, string][] = [
            [/^Order placed$/, 'تم تسجيل الطلب'], [/^Items changed$/, 'تغيّرت البنود'], [/^Labels made: (\d+)$/, 'أُنشئت الملصقات: $1'], [/^Labels printed again: (\d+)$/, 'أُعيدت طباعة الملصقات: $1'], [/^Parcel (\d+): (\d+) of (\d+)$/, 'الطرد $1: تم $2 من $3'],
            [/^Invoice (#\d+) created$/, 'أُنشئت الفاتورة $1'], [/^Invoice (#\d+) created automatically \(order paid\)$/, 'أُنشئت الفاتورة $1 تلقائيًا بعد الدفع'], [/^Invoice (#\d+) created automatically \(order fulfilled\)$/, 'أُنشئت الفاتورة $1 تلقائيًا بعد التسليم'],
            [/^Invoice (#\d+) cancelled$/, 'أُلغيت الفاتورة $1'], [/^Invoice (#\d+) cancelled with the order$/, 'أُلغيت الفاتورة $1 مع الطلب'], [/^Invoice (#\d+) kept — it holds a payment.*$/, 'بقيت الفاتورة $1 لأن عليها دفعة. رد المبلغ من المالية.'], [/^Invoice (#\d+) kept — it was issued.*$/, 'بقيت الفاتورة $1 لأنها أُصدرت. ألغها من المالية.'],
        ];
        const hit = known.find(([p]) => p.test(text));
        return hit ? tr(text, text.replace(hit[0], hit[1])) : text;
    };
}
