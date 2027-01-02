'use client';

/** One invoice: how it is written, where it stands, and what can be done with it. */
import axios from 'axios';
import { Download, Send } from 'lucide-react';
import { ReactNode, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { useOrganization } from '@hooks/useOrganization';
import { Link } from '@/lib/inertia';
import { costOf } from '@shared/totals';
import { Back, Badge, Field, isoToday, Option, post, Row, Tone, useApi, useDialogs, useRun, useWords, Words } from './kit';
import { Payments } from './finance-more';
import { Lines } from './lines';
import { Paper, PrintButton } from './paper';
import { useAction } from './products/list';

export const finance = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/finance/run', { action, input });
export const useFinance = (action: string, input: object | null) => useAction<Row>(action, input, finance);

export const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['sent', ['Sent', 'مرسلة']], ['paid', ['Paid', 'مدفوعة']], ['void', ['Void', 'ملغاة']]];
const MORE: Record<string, [Words, Tone]> = {
    send_failed: [['Not delivered', 'لم تصل'], 'bad'], overdue: [['Overdue', 'متأخرة'], 'bad'], part: [['Partly paid', 'مدفوعة جزئيًا'], 'info'], partially_refunded: [['Partly refunded', 'مستردة جزئيًا'], 'warn'], refunded: [['Refunded', 'مستردة'], 'neutral'],
};
const TONE: Record<string, Tone> = { draft: 'neutral', sent: 'info', paid: 'good', void: 'neutral' };
export const late = (r: Row) => r.status === 'sent' && String(r.due_on).slice(0, 10) < isoToday();
const more = (r: Row): string | null =>
    r.status === 'draft' && r.send_failed_at ? 'send_failed' : late(r) ? 'overdue' : r.status === 'sent' && r.paid_amount > 0 ? 'part' : r.status === 'paid' && r.credited > 0 ? (r.credited >= r.total - 0.01 ? 'refunded' : 'partially_refunded') : null;

export function StateBadge({ row }: { row: Row }) {
    const { say, label } = useWords();
    const key = more(row);
    return key ? <Badge tone={MORE[key][1]}>{say(MORE[key][0])}</Badge> : <Badge tone={TONE[row.status]}>{label(STATUS, row.status)}</Badge>;
}

const dayOf = (v: unknown) => String(v ?? '').slice(0, 10);
const byRegion = (v: Row) => Boolean(v.region);

/** What the invoice comes to, while it is being written. The server counts with the same rules. */
function Totals({ all, regions, currency }: { all: Row; regions: Row[]; currency: string }) {
    const { tr, money } = useWords();
    const rate = all.region ? Number(regions.find((r) => r.region === all.region)?.rate ?? 0) : Number(all.tax_rate || 0);
    const items = (Array.isArray(all.items) ? all.items : []).map((i: Row) => ({ quantity: Number(i.quantity) || 0, unit_price: Number(i.unit_price) || 0, discount: Number(i.discount) || 0 }));
    const sum = costOf(items, { tax_rate: rate, tax_inclusive: all.tax_inclusive, discount_type: all.discount_type, discount_value: all.discount_type ? Number(all.discount_value) || 0 : 0 });
    const cash = (n: number) => money(n, /^[A-Za-z]{3}$/.test(all.currency ?? '') ? all.currency.toUpperCase() : currency);
    const lines: [string, string][] = [[tr('Subtotal', 'المجموع'), cash(sum.subtotal)], ...(sum.discount ? [[tr('Discount', 'خصم'), `− ${cash(sum.discount)}`] as [string, string]] : []), [all.tax_inclusive ? tr('Tax inside the prices', 'ضريبة داخل الأسعار') : tr('Tax', 'الضريبة'), cash(sum.tax)]];
    return (
        <dl className="space-y-1 rounded-lg bg-carbon-50 p-3 text-body-sm tabular-nums">
            {lines.map(([name, value]) => <div key={name} className="flex justify-between gap-4 text-carbon-600"><dt>{name}</dt><dd dir="ltr">{value}</dd></div>)}
            <div className="flex justify-between gap-4 border-t border-carbon-200 pt-1 font-semibold"><dt>{tr('Total', 'الإجمالي')}</dt><dd>{cash(sum.total)}</dd></div>
        </dl>
    );
}

export const regionField = (regions: Row[]): Field[] => (regions.length ? [{ name: 'region', label: ['Tax of a place', 'ضريبة منطقة'], type: 'select', half: true, options: [['', ['Write the rate myself', 'أكتب النسبة بنفسي']], ...regions.map((r) => [r.region, [`${r.region} · ${r.rate}%`, `${r.region} · ${r.rate}%`]] as Option)] }] : []);

export const invoiceFields = (settings: Row, regions: Row[]): Field[] => [
    { name: 'contact_id', label: ['Customer', 'العميل'], type: 'ref', from: 'contacts', half: true },
    { name: 'customer_name', label: ['Or write a name', 'أو اكتب الاسم'], half: true },
    { name: 'items', label: ['Lines', 'البنود'], type: 'custom', big: true, render: (v, change) => <Lines discount value={v} onChange={change} /> },
    ...regionField(regions),
    { name: 'tax_rate', label: ['Tax %', 'الضريبة %'], type: 'number', half: regions.length > 0, when: (v) => !byRegion(v) },
    { name: 'discount_type', label: ['Discount on the invoice', 'خصم على الفاتورة'], type: 'select', half: true, options: [['', ['None', 'بدون']], ['percent', ['Percent', 'نسبة مئوية']], ['flat', ['Amount', 'مبلغ']]] },
    { name: 'discount_value', label: ['How much off', 'قيمة الخصم'], type: 'number', half: true, required: true, when: (v) => Boolean(v.discount_type) },
    { name: 'tax_inclusive', label: ['The prices already include the tax', 'الأسعار شاملة الضريبة'], type: 'switch' },
    { name: 'totals', label: ['It comes to', 'الناتج'], type: 'custom', render: (_, __, all) => <Totals all={all} regions={regions} currency={settings.currency} /> },
    { name: 'issued_on', label: ['Date', 'التاريخ'], type: 'date', half: true, required: true },
    { name: 'due_on', label: ['Due', 'الاستحقاق'], type: 'date', half: true, required: true },
    { name: 'currency', label: ['Currency', 'العملة'], half: true },
    { name: 'payment_terms', label: ['Payment terms', 'شروط الدفع'], half: true, hint: ['For example: Net 14.', 'مثل: خلال 14 يومًا.'] },
    { name: 'reference_number', label: ['Your reference', 'رقم مرجعي'], half: true },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
];

const CHANNELS: readonly Option[] = [['', ['Email and WhatsApp', 'البريد وواتساب']], ['email', ['Email', 'البريد']], ['whatsapp', ['WhatsApp', 'واتساب']], ['sms', ['SMS', 'رسالة نصية']]];
const TONES: readonly Option[] = [['', ['Choose for me', 'اختر لي']], ['gentle', ['Gentle', 'لطيفة']], ['firm', ['Firm', 'حازمة']], ['urgent', ['Urgent', 'عاجلة']]];
const REFUNDS: readonly Option[] = [['bank_transfer', ['Bank transfer', 'تحويل بنكي']], ['cash', ['Cash', 'نقدي']], ['card', ['Card', 'بطاقة']], ['none', ['Not returned, kept as credit', 'لم تُرد، رصيد للعميل']]];
export const PLAN: Field[] = [
    { name: 'count', label: ['Number of parts', 'عدد الأقساط'], type: 'number', step: '1', required: true, half: true, hint: ['From 2 to 12.', 'من 2 إلى 12.'] },
    { name: 'frequency', label: ['Every', 'كل'], type: 'select', half: true, options: [['monthly', ['Month', 'شهر']], ['weekly', ['Week', 'أسبوع']], ['quarterly', ['3 months', '3 أشهر']]] },
    { name: 'first_due_date', label: ['First part on', 'أول قسط يوم'], type: 'date' },
];

/** Why nothing went out, in the words of the reader. */
export const heldBack = (tr: (en: string, ar: string) => string, code?: string | null): string => ({
    not_connected: tr('This channel is not connected yet.', 'هذه القناة غير متصلة بعد.'), no_recipient: tr('The customer has no address for this channel.', 'لا يوجد عنوان للعميل على هذه القناة.'), quiet_hours: tr('It is night for the customer. Try in the morning.', 'الوقت متأخر الآن. حاول في الصباح.'),
    send_disabled: tr('Sending is switched off.', 'الإرسال متوقف.'), not_in_allowlist: tr('This system may not write to that address.', 'هذا النظام غير مسموح له بمراسلة هذا العنوان.'), throttled: tr('Too many messages for now. Try later.', 'رسائل كثيرة الآن. حاول لاحقًا.'), duplicate: tr('The same message already went out today.', 'أُرسلت الرسالة نفسها اليوم بالفعل.'),
    cadence: tr('A reminder already went out in the last 3 days.', 'أُرسل تذكير خلال آخر 3 أيام.'), already_reminded_today: tr('A reminder already went out today.', 'أُرسل تذكير اليوم بالفعل.'), disputed: tr('The customer disputes this invoice, so no reminders go out.', 'العميل معترض على هذه الفاتورة، لذلك لا تُرسل تذكيرات.'),
} as Record<string, string>)[code ?? ''] ?? tr('The message could not be delivered.', 'تعذر توصيل الرسالة.');

/** The invoice as the customer sees it, with its payments, its plan and its link. */
export function Invoice({ row: first, onBack }: { row: Row; onBack: () => void }) {
    const { tr, day, lang } = useWords();
    const org = useOrganization();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const [row, setRow] = useState(first);
    const { data: detail, reload } = useFinance('get_invoice_detail', { invoice_id: row.id });
    const { data: customer, reload: again } = useApi<Row>(row.contact_id ? `/api/records/contacts/${row.contact_id}` : null);
    const refresh = async () => { setRow((await axios.get<Row>(`/api/records/invoices/${row.id}`)).data); reload(); again(); };
    const about = { invoice_id: row.id };
    const send = () => dialogs.form(tr('Send to the customer', 'إرسال إلى العميل'), {
        submit: tr('Send', 'إرسال'), fields: [{ name: 'channel', label: ['Through', 'عن طريق'], type: 'select', options: CHANNELS }], save: ({ channel }) => finance('send_invoice', { ...about, ...(channel ? { channels: [channel] } : {}) }),
        onDone: (r: Row) => { notice(r.delivered ? tr('The invoice was sent.', 'تم إرسال الفاتورة.') : heldBack(tr, r.results.find((x: Row) => x.reason_code)?.reason_code), !!r.delivered); void refresh(); },
    });
    const remind = () => dialogs.form(tr('Remind the customer', 'تذكير العميل'), {
        submit: tr('Send', 'إرسال'),
        fields: [{ name: 'channel', label: ['Through', 'عن طريق'], type: 'select', options: CHANNELS, half: true }, { name: 'tone', label: ['Tone', 'النبرة'], type: 'select', options: TONES, half: true }, { name: 'force', label: ['Even if one went out in the last 3 days', 'حتى لو أُرسل تذكير خلال آخر 3 أيام'], type: 'switch' }],
        save: ({ channel, ...body }) => finance('send_reminder', { ...about, ...body, ...(channel ? { channels: [channel] } : {}) }),
        onDone: (r: Row) => { notice(r.status === 'reminder_sent' ? tr('The reminder was sent.', 'تم إرسال التذكير.') : heldBack(tr, r.deferred_reason ?? r.results?.find((x: Row) => x.reason_code)?.reason_code), r.status === 'reminder_sent'); void refresh(); },
    });
    const plan = () => dialogs.form(tr('Split into parts', 'تقسيط الفاتورة'), { submit: tr('Make the plan', 'إنشاء الخطة'), initial: { count: 3, first_due_date: isoToday(7) }, fields: PLAN, save: (body) => finance('create_payment_plan', { ...about, ...body }), onDone: () => void refresh() });
    const back = Math.round((row.paid_amount - row.credited) * 100) / 100;
    const credit = () => dialogs.form(tr('Credit note', 'إشعار دائن'), {
        submit: tr('Issue the credit note', 'إصدار الإشعار'), initial: { amount: back },
        fields: [{ name: 'amount', label: ['Amount', 'المبلغ'], type: 'number', required: true, half: true, hint: [`Up to ${back}`, `حتى ${back}`] }, { name: 'refund_method', label: ['Money returned by', 'رُد المبلغ عن طريق'], type: 'select', options: REFUNDS, half: true }, { name: 'reason', label: ['Reason', 'السبب'] }],
        save: (body) => finance('issue_credit_note', { ...about, ...body }), onDone: () => { notice(tr('The credit note was issued.', 'صدر الإشعار الدائن.')); void refresh(); },
    });
    const escalate = () => dialogs.form(tr('Hand to operations', 'تحويل إلى العمليات'), { submit: tr('Hand over', 'تحويل'), fields: [{ name: 'notes', label: ['What should they know?', 'ماذا يجب أن يعرفوا؟'], type: 'textarea', rows: 3 }], save: (body) => finance('escalate_to_ops', { ...about, ...body }), onDone: () => { notice(tr('Operations will look at it.', 'ستتابعها العمليات.')); void refresh(); } });
    const open = row.status === 'sent';
    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <Back onClick={onBack} />
                <div className="mb-4 flex flex-wrap gap-2">
                    <a href={`/api/finance/invoices/${row.id}/pdf?lang=${lang}`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-2 rounded-lg border border-carbon-200 bg-card px-3 text-xs font-semibold text-carbon-800 hover:bg-carbon-50"><Download size={15} />{tr('Download PDF', 'تنزيل PDF')}</a>
                    <PrintButton id="invoice" title={`${tr('Invoice', 'فاتورة')} ${row.number}`} />
                </div>
            </div>
            {row.status !== 'void' && (
                <div className="mb-4 flex flex-wrap gap-2">
                    <Button size="sm" onClick={send}><Send size={15} />{row.status === 'draft' ? tr('Send to the customer', 'إرسال إلى العميل') : tr('Send again', 'إعادة الإرسال')}</Button>
                    {open && <Button size="sm" variant="secondary" onClick={remind}>{tr('Send a reminder', 'إرسال تذكير')}</Button>}
                    {open && !(detail?.plan?.status === 'active') && <Button size="sm" variant="secondary" onClick={plan}>{tr('Split into parts', 'تقسيط الفاتورة')}</Button>}
                    {late(row) && <Button size="sm" variant="secondary" loading={busy === 'escalate'} onClick={escalate}>{tr('Hand to operations', 'تحويل إلى العمليات')}</Button>}
                    {row.status === 'paid' && back > 0 && <Button size="sm" variant="secondary" onClick={credit}>{tr('Give a credit note', 'إصدار إشعار دائن')}</Button>}
                </div>
            )}
            <div className="space-y-5">
                <Panel bodyClassName="p-5 sm:p-8">
                    <Paper
                        title={tr('Invoice', 'فاتورة')} business={org?.name} row={row}
                        facts={[
                            [tr('Customer', 'العميل'), row.customer_name], [tr('Date', 'التاريخ'), day(row.issued_on)], [tr('Due', 'الاستحقاق'), day(row.due_on)], [tr('Status', 'الحالة'), <StateBadge key="state" row={row} />],
                            ...(row.payment_terms ? [[tr('Payment terms', 'شروط الدفع'), row.payment_terms] as [string, ReactNode]] : []),
                            ...(row.order_id ? [[tr('Order', 'الطلب'), <Link key="order" dir="ltr" className="underline underline-offset-2" href={`/products?order=${row.order_id}`}>{row.reference_number}</Link>] as [string, ReactNode]] : row.reference_number ? [[tr('Reference', 'المرجع'), row.reference_number] as [string, ReactNode]] : []),
                        ]}
                    />
                    {row.order_id && row.status !== 'void' && <p className="mt-5 text-xs text-carbon-500">{tr('Its lines are those of the order. To change them, void this invoice, change the order, and invoice it again.', 'بنودها هي بنود الطلب. لتغييرها ألغِ هذه الفاتورة، ثم عدّل الطلب وأنشئ فاتورة جديدة.')}</p>}
                </Panel>
                {detail?.plan && detail.plan.status !== 'cancelled' && <Plan plan={detail.plan} currency={row.currency} />}
                {detail?.credits.length > 0 && <Credits rows={detail!.credits} currency={row.currency} />}
                {['sent', 'paid'].includes(row.status) && <Payments row={row} plan={detail?.plan?.status === 'active' ? detail.plan : null} credit={customer?.credit_balance ?? 0} onChange={(r) => { setRow(r); reload(); again(); }} />}
            </div>
        </>
    );
}

function Plan({ plan, currency }: { plan: Row; currency: string }) {
    const { tr, money, day } = useWords();
    return (
        <Panel title={tr('Payment plan', 'خطة الأقساط')} sub={tr(`${money(plan.paid, currency)} of ${money(plan.total, currency)} paid`, `دُفع ${money(plan.paid, currency)} من ${money(plan.total, currency)}`)}>
            <div className="h-2 overflow-hidden rounded-full bg-carbon-100"><div className="h-2 rounded-full bg-blaze-500" style={{ width: `${Math.min(100, plan.progress)}%` }} /></div>
            <ul className="mt-3 divide-y divide-carbon-100 text-body-sm">
                {plan.installments.map((p: Row) => (
                    <li key={p.index} className="flex items-center justify-between gap-3 py-2.5 tabular-nums">
                        <span>{p.index + 1} · {day(p.dueDate)}</span>
                        <span className="flex items-center gap-2 font-medium">{money(p.amount, currency)}<Badge tone={p.status === 'paid' ? 'good' : dayOf(p.dueDate) < isoToday() ? 'bad' : 'neutral'}>{p.status === 'paid' ? tr('Paid', 'مدفوعة') : dayOf(p.dueDate) < isoToday() ? tr('Overdue', 'متأخرة') : tr('Waiting', 'منتظر')}</Badge></span>
                    </li>
                ))}
            </ul>
        </Panel>
    );
}

function Credits({ rows, currency }: { rows: Row[]; currency: string }) {
    const { tr, money, day, label } = useWords();
    return (
        <Panel title={tr('Credit notes', 'الإشعارات الدائنة')}>
            <ul className="divide-y divide-carbon-100 text-body-sm">
                {rows.map((c) => <li key={c.id} className="flex items-center justify-between gap-3 py-2.5"><div className="min-w-0"><p>#{c.number} · {day(c.date)} · {label(REFUNDS, c.method)}</p>{c.reason && <p dir="auto" className="text-xs text-carbon-500 [overflow-wrap:anywhere]">{c.reason}</p>}</div><span className="shrink-0 font-semibold tabular-nums">{money(c.amount, currency)}</span></li>)}
            </ul>
        </Panel>
    );
}
