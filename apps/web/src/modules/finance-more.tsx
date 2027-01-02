'use client';

import { Select } from '@components/Controls';
import axios from 'axios';
import { Banknote, Link2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { useOrganization } from '@hooks/useOrganization';
import { cn } from '@/lib/utils';
import { Badge, Bars, Columns, Field, inputClass, isoToday, Loading, Option, Picker, post, Records, Row, ShareLink, useApi, useDialogs, useRun, useWords } from './kit';
import { regionField } from './finance-invoice';
import { KeyFigures } from './finance-desk';
import { Lines } from './lines';
import { PrintButton } from './paper';

const METHODS: readonly Option[] = [['cash', ['Cash', 'نقدي']], ['bank', ['Bank transfer', 'تحويل بنكي']], ['card', ['Card', 'بطاقة']], ['wallet', ['Mobile wallet', 'محفظة إلكترونية']], ['cheque', ['Cheque', 'شيك']], ['online', ['Online', 'أونلاين']], ['other', ['Other', 'أخرى']]];
const EVERY: readonly Option[] = [['month', ['Every month', 'كل شهر']], ['week', ['Every week', 'كل أسبوع']], ['quarter', ['Every 3 months', 'كل 3 أشهر']], ['year', ['Every year', 'كل سنة']]];
const REPEATS: readonly Option[] = [['invoice', ['Invoice for a customer', 'فاتورة لعميل']], ['expense', ['Expense', 'مصروف']]];

/** What was paid for one invoice, in one go or in parts. */
export function Payments({ row, plan, credit = 0, onChange }: { row: Row; plan?: Row | null; /** What the customer paid too much before. */ credit?: number; onChange: (row: Row) => void }) {
    const { tr, money, day, label } = useWords();
    const { data, error, reload } = useApi<Row>(`/api/finance/invoices/${row.id}/payments`);
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const left = Math.round((row.total - row.paid_amount) * 100) / 100;
    const changed = (r?: Row) => { if (r) { onChange(r); reload(); } };
    const add = () =>
        dialogs.form(tr('Add a payment', 'إضافة دفعة'), {
            initial: { amount: left, payment_date: isoToday() },
            fields: [
                { name: 'amount', label: ['Amount', 'المبلغ'], type: 'number', required: true, half: true, hint: [`Left to pay: ${left}`, `المتبقي: ${left}`] },
                { name: 'payment_date', label: ['Date', 'التاريخ'], type: 'date', required: true, half: true },
                { name: 'payment_method', label: ['Paid by', 'طريقة الدفع'], type: 'select', options: METHODS, half: true },
                { name: 'notes', label: ['Note', 'ملاحظة'], half: true },
                { name: 'reference', label: ['Reference', 'المرجع'], half: true },
                { name: 'allow_overpayment', label: ['Keep what is too much as credit of the customer', 'احتفظ بالزيادة كرصيد للعميل'], type: 'switch', when: (v) => Number(v.amount) > left },
            ],
            save: async (body) => {
                await post('/api/app/finance/run', { action: 'record_payment', input: { ...body, invoice_id: row.id, plan_id: plan?.id } });
                return (await axios.get<Row>(`/api/records/invoices/${row.id}`)).data;
            },
            onDone: changed,
        });
    return (
        <Panel title={tr('Payments', 'الدفعات')} sub={row.paid_amount > 0 && left > 0 ? tr(`${money(left, row.currency)} left`, `متبقي ${money(left, row.currency)}`) : undefined} action={row.status === 'sent' && left > 0 && <Button size="sm" onClick={add}><Banknote size={15} />{tr('Add a payment', 'إضافة دفعة')}</Button>}>
            {credit > 0 && <p className="mb-3 text-body-sm text-carbon-600">{tr('Credit of the customer from earlier payments:', 'رصيد للعميل من دفعات سابقة:')} <b className="tabular-nums">{money(credit, row.currency)}</b></p>}
            {!data ? <Loading error={error} reload={reload} /> : !data.payments.length ? <p className="text-body-sm text-carbon-500">{tr('Nothing was paid yet.', 'لم يُدفع شيء بعد.')}</p> : (
                <ul className="divide-y divide-carbon-100 text-body-sm">
                    {data.payments.map((p: Row) => (
                        <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                            <div className="min-w-0"><p>{day(p.paid_on)} · {label(METHODS, p.method)}</p>{p.note && <p dir="auto" className="text-xs text-carbon-500 [overflow-wrap:anywhere]">{p.note}</p>}</div>
                            <span className="flex shrink-0 items-center gap-1 font-semibold tabular-nums">{money(p.amount, p.currency)}{!p.bank_id && <Button size="sm" variant="ghost" className="px-2" loading={busy === p.id} aria-label={tr('Remove the payment', 'حذف الدفعة')} onClick={() => void run(p.id, () => axios.delete<Row>(`/api/finance/invoices/${row.id}/payments/${p.id}`).then((r) => r.data)).then(changed)}><Trash2 size={15} /></Button>}</span>
                        </li>
                    ))}
                </ul>
            )}
            <div className="mt-5 border-t border-carbon-100 pt-5">
                {row.slug ? <ShareLink path={`/invoice/${row.slug}`} /> : <Button size="sm" variant="secondary" loading={busy === 'share'} onClick={() => void run('share', () => post<Row>(`/api/finance/invoices/${row.id}/share`)).then((r) => r && onChange({ ...row, slug: r.slug }))}><Link2 size={15} />{tr('Make a link for the customer', 'إنشاء رابط للعميل')}</Button>}
            </div>
        </Panel>
    );
}

const isInvoice = (v: Row) => v.kind !== 'expense';
const isExpense = (v: Row) => v.kind === 'expense';
const REPEATING: Field[] = [
    { name: 'kind', label: ['What repeats', 'ما الذي يتكرر'], type: 'select', options: REPEATS },
    { name: 'title', label: ['Title', 'العنوان'], required: true, hint: ['Written on every invoice or expense it makes.', 'يُكتب على كل فاتورة أو مصروف ينتج عنه.'] },
    { name: 'contact_id', label: ['Customer', 'العميل'], type: 'ref', from: 'contacts', half: true, when: isInvoice },
    { name: 'customer_name', label: ['Or write a name', 'أو اكتب الاسم'], half: true, when: isInvoice },
    { name: 'items', label: ['Lines', 'البنود'], type: 'custom', big: true, render: (v, change) => <Lines discount value={v} onChange={change} />, when: isInvoice },
    { name: 'tax_rate', label: ['Tax %', 'الضريبة %'], type: 'number', when: isInvoice },
    { name: 'category', label: ['Category', 'التصنيف'], required: true, half: true, when: isExpense },
    { name: 'amount', label: ['Amount', 'المبلغ'], type: 'number', required: true, half: true, when: isExpense },
    { name: 'vendor', label: ['Paid to', 'المدفوع له'], when: isExpense },
    { name: 'every', label: ['Repeats', 'التكرار'], type: 'select', options: EVERY },
    { name: 'next_on', label: ['Next date', 'التاريخ القادم'], type: 'date', required: true, half: true },
    { name: 'ends_on', label: ['Stops after', 'يتوقف بعد'], type: 'date', half: true, hint: ['Leave empty to go on.', 'اتركه فارغًا ليستمر.'] },
    { name: 'send', label: ['Mark the invoice as sent at once', 'اعتبار الفاتورة مرسلة فورًا'], type: 'switch', hint: ['Without this it waits for you as a draft.', 'بدون ذلك تنتظرك كمسودة.'], when: isInvoice },
    { name: 'active', label: ['Working', 'يعمل'], type: 'switch' },
];

export function Recurring({ settings }: { settings: Row | null }) {
    const { tr, money, day, label } = useWords();
    const { data: places } = useApi<Row>('/api/records/tax_rates?all=1');
    if (!settings || !places) return <Loading />;
    const fields = REPEATING.flatMap((f) => (f.name === 'tax_rate' ? [...regionField(places.data).map((r) => ({ ...r, half: false, when: isInvoice })), { ...f, when: (v: Row) => isInvoice(v) && !v.region }] : [f]));
    return (
        <Records
            resource="recurring" fields={fields} add={['Add something that repeats', 'إضافة بند متكرر']} defaults={{ active: true, next_on: isoToday(), tax_rate: settings.tax_rate }}
            empty={['Nothing repeats yet. Subscriptions, rent and monthly retainers are made by themselves on their day.', 'لا يوجد ما يتكرر بعد. الاشتراكات والإيجار والعقود الشهرية تُسجَّل تلقائيًا في يومها.']}
            columns={[
                { key: 'title', label: ['Title', 'العنوان'] },
                { key: 'kind', label: ['What repeats', 'ما الذي يتكرر'], render: (r) => label(REPEATS, r.kind) },
                { key: 'every', label: ['Repeats', 'التكرار'], render: (r) => label(EVERY, r.every) },
                { key: 'next_on', label: ['Next date', 'التاريخ القادم'], render: (r) => (r.active ? day(r.next_on) : '—') },
                { key: 'active', label: ['Status', 'الحالة'], render: (r) => (r.last_error ? <span title={r.last_error}><Badge tone="bad">{tr('Could not be made', 'تعذر إنشاؤها')}</Badge></span> : <Badge tone={r.active ? 'good' : 'neutral'}>{r.active ? tr('Working', 'يعمل') : tr('Stopped', 'متوقف')}</Badge>) },
                { key: 'amount', label: ['Amount', 'المبلغ'], end: true, render: (r) => money(r.amount, settings.currency) },
            ]}
        />
    );
}

export function Budgets({ currency }: { currency: string }) {
    const { tr, money } = useWords();
    const { data, reload } = useApi<Row>('/api/finance/reports');
    const of = (r: Row): Row => data?.budgets.find((b: Row) => b.id === r.id) ?? { spent: 0, percent: 0 };
    return (
        <Records
            resource="budgets" add={['Add a budget', 'إضافة ميزانية']} onChanged={reload}
            fields={[
                { name: 'category', label: ['Expense category', 'تصنيف المصروف'], required: true, hint: ['The same word you use in expenses.', 'نفس الكلمة المستخدمة في المصروفات.'] },
                { name: 'amount', label: ['Each month', 'كل شهر'], type: 'number', required: true },
            ]}
            empty={['No budgets yet. Set how much a category may cost each month, and you are told when it goes over.', 'لا توجد ميزانيات بعد. حدد كم يمكن أن يكلف كل تصنيف شهريًا، ونخبرك عند تجاوزه.']}
            columns={[
                { key: 'category', label: ['Category', 'التصنيف'] },
                { key: 'used', label: ['Used this month', 'المستخدم هذا الشهر'], render: (r) => (
                    <span className="flex items-center gap-2"><span className="h-2 w-24 overflow-hidden rounded-full bg-carbon-100 sm:w-36"><span className={cn('block h-2 rounded-full', of(r).percent > 100 ? 'bg-error' : 'bg-carbon-700')} style={{ width: `${Math.min(100, of(r).percent)}%` }} /></span>{of(r).percent > 100 ? <Badge tone="bad">{of(r).percent}%</Badge> : <span className="tabular-nums">{of(r).percent}%</span>}</span>
                ) },
                { key: 'spent', label: ['Spent', 'المصروف'], end: true, render: (r) => money(of(r).spent, currency) },
                { key: 'amount', label: ['Budget', 'الميزانية'], end: true, render: (r) => money(r.amount, currency) },
                { key: 'left', label: ['Left', 'المتبقي'], end: true, render: (r) => (of(r).spent > r.amount ? <span className="text-error">{tr('Over by', 'تجاوز')} {money(of(r).spent - r.amount, currency)}</span> : money(r.amount - of(r).spent, currency)) },
            ]}
        />
    );
}

export function Reports() {
    const { tr, money, month, num } = useWords();
    const now = new Date().getFullYear();
    const [year, setYear] = useState(now);
    const { data, error, reload } = useApi<Row>(`/api/finance/reports?year=${year}`);
    if (!data) return <Loading error={error} reload={reload} />;
    const cash = (n: number) => money(n, data.currency);
    const ages = ([['current', tr('Not due yet', 'لم تستحق بعد')], ['days30', tr('1–30 days late', 'متأخرة 1–30 يومًا')], ['days60', tr('31–60 days late', 'متأخرة 31–60 يومًا')], ['days90', tr('61–90 days late', 'متأخرة 61–90 يومًا')], ['older', tr('More than 90 days', 'أكثر من 90 يومًا')]] as const).map(([key, name]) => ({ name, value: data.ages[key], text: cash(data.ages[key]) }));
    return (
        <div className="space-y-5">
            <div className="flex justify-end">
                <Select aria-label={tr('Year', 'السنة')} value={year} onChange={(e) => setYear(Number(e.target.value))} className={cn(inputClass, 'h-10 w-auto')}>{Array.from({ length: 5 }, (_, i) => now - i).map((y) => <option key={y} value={y}>{y}</option>)}</Select>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <KpiCard accent="neutral" label={tr('Income', 'الدخل')} value={cash(data.income)} hint={tr('Payments received', 'الدفعات المستلمة')} />
                <KpiCard accent="neutral" label={tr('Expenses', 'المصروفات')} value={cash(data.expenses)} />
                <KpiCard accent={data.profit < 0 ? 'error' : 'neutral'} label={tr('Profit', 'الربح')} value={cash(data.profit)} hint={data.income > 0 ? tr(`${num((data.profit / data.income) * 100)}% of income`, `${num((data.profit / data.income) * 100)}% من الدخل`) : undefined} />
            </div>
            <Panel title={tr('Profit and loss by month', 'الأرباح والخسائر شهريًا')}>
                <Columns title={tr('Profit and loss by month', 'الأرباح والخسائر شهريًا')} series={[tr('Income', 'الدخل'), tr('Expenses', 'المصروفات')]} rows={data.months.map((m: Row) => ({ name: month(m.month), values: [m.income, m.expenses] }))} format={cash} />
            </Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Expenses by category', 'المصروفات حسب التصنيف')}><Bars rows={data.categories.slice(0, 12).map((c: Row) => ({ ...c, text: cash(c.value) }))} empty={tr('No expenses in this year.', 'لا توجد مصروفات في هذه السنة.')} /></Panel>
                <Panel title={tr('What customers owe, by age', 'مستحقات العملاء حسب التأخير')}>
                    <Bars rows={ages} empty={tr('Nobody owes you anything.', 'لا توجد مستحقات على العملاء.')} />
                    {data.debtors.length > 0 && <ul className="mt-5 divide-y divide-carbon-100 border-t border-carbon-100 text-body-sm">{data.debtors.map((d: Row) => <li key={d.name} className="flex items-start justify-between gap-3 py-2"><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{d.name}{d.days > 0 && <span className="block text-xs text-error">{tr(`${d.days} days late`, `متأخر ${d.days} يومًا`)}</span>}</span><span className="shrink-0 font-medium tabular-nums">{cash(d.value)}</span></li>)}</ul>}
                </Panel>
            </div>
            <KeyFigures />
            <Statement />
        </div>
    );
}

function Statement() {
    const { tr, money, day } = useWords();
    const org = useOrganization();
    const [contact, setContact] = useState('');
    const { data, error, reload } = useApi<Row>(contact ? `/api/finance/statement/${contact}` : null);
    return (
        <Panel title={tr('Customer statement', 'كشف حساب عميل')} action={contact && data?.lines.length ? <PrintButton id="statement" title={tr('Statement', 'كشف حساب')} /> : undefined}>
            <Picker from="contacts" label={tr('Customer', 'العميل')} value={contact} onChange={(id) => setContact(id)} />
            {contact && !data && <div className="mt-5"><Loading error={error} reload={reload} /></div>}
            {contact && data && (!data.lines.length ? <p className="mt-5 text-body-sm text-carbon-500">{tr('No sent invoices for this customer.', 'لا توجد فواتير مرسلة لهذا العميل.')}</p> : (
                <div id="statement" className="relative mt-5 overflow-x-auto">
                    <h2 dir="auto" className="font-display text-xl font-bold [overflow-wrap:anywhere]">{data.customer}</h2>
                    <p dir="auto" className="text-body-sm text-carbon-600">{org?.name} · {day(isoToday())}</p>
                    <table className="mt-4 w-full text-body-sm tabular-nums">
                        <thead><tr className="border-b border-carbon-200 text-xs text-carbon-500">{[tr('Date', 'التاريخ'), tr('What', 'البيان')].map((h) => <th key={h} scope="col" className="py-2 pe-3 text-start font-medium">{h}</th>)}{[tr('Billed', 'عليه'), tr('Paid', 'دفع'), tr('Balance', 'الرصيد')].map((h) => <th key={h} scope="col" className="e py-2 ps-3 text-end font-medium">{h}</th>)}</tr></thead>
                        <tbody>{data.lines.map((l: Row, i: number) => <tr key={i} className="border-b border-carbon-100"><td className="whitespace-nowrap py-2 pe-3">{day(l.date)}</td><td className="py-2 pe-3">{l.kind === 'invoice' ? tr('Invoice', 'فاتورة') : l.kind === 'credit_note' ? tr('Credit note', 'إشعار دائن') : l.kind === 'refund' ? tr('Money returned, note', 'مبلغ مسترد، إشعار') : tr('Payment for', 'دفعة للفاتورة')} #{l.number}</td><td className="e py-2 ps-3 text-end">{l.billed ? money(l.billed, data.currency) : ''}</td><td className="e py-2 ps-3 text-end">{l.paid ? money(l.paid, data.currency) : ''}</td><td className="e py-2 ps-3 text-end font-medium">{money(l.balance, data.currency)}</td></tr>)}</tbody>
                    </table>
                </div>
            ))}
        </Panel>
    );
}
