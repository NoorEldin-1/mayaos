'use client';

import { AlertTriangle, ArrowDownUp, Landmark, Printer, TrendingUp, Wallet } from 'lucide-react';
import { ChangeEvent, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { useOrganization } from '@hooks/useOrganization';
import { cn } from '@/lib/utils';
import { Back, Badge, Bars, Columns, Empty, Field, inputClass, isoToday, Loading, Option, post, Records, Row, Section, Tone, useApi, useDialogs, useRun, useWords } from './kit';
import { Lines } from './lines';
import { useSettings } from './shared';

const STATUS: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['sent', ['Sent', 'مرسلة']], ['paid', ['Paid', 'مدفوعة']], ['void', ['Void', 'ملغاة']]];
const TONE: Record<string, Tone> = { draft: 'neutral', sent: 'info', paid: 'good', void: 'neutral' };
const late = (r: Row) => r.status === 'sent' && r.due_on.slice(0, 10) < isoToday();

function Overview({ go }: { go: (tab: string) => void }) {
    const { tr, money, month } = useWords();
    const { data, error, reload } = useApi<Row>('/api/finance/summary');
    if (!data) return <Loading error={error} reload={reload} />;
    const cash = (n: number) => money(n, data.currency);
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard accent="neutral" icon={Wallet} label={tr('Income this month', 'دخل هذا الشهر')} value={cash(data.this_month.income)} hint={tr('Paid invoices', 'الفواتير المدفوعة')} />
                <KpiCard accent="neutral" icon={ArrowDownUp} label={tr('Expenses this month', 'مصروفات هذا الشهر')} value={cash(data.this_month.expenses)} />
                <KpiCard accent="neutral" icon={TrendingUp} label={tr('Waiting to be paid', 'بانتظار السداد')} value={cash(data.outstanding)} />
                <KpiCard accent={data.overdue.count ? 'error' : 'neutral'} icon={AlertTriangle} label={tr('Overdue', 'متأخرة السداد')} value={cash(data.overdue.value)} hint={tr(`${data.overdue.count} invoices`, `${data.overdue.count} فاتورة`)} />
            </div>
            {data.other_currency_invoices > 0 && <p className="text-body-sm text-carbon-500">{tr(`${data.other_currency_invoices} invoices in another currency are not counted here.`, `${data.other_currency_invoices} فاتورة بعملة أخرى غير محسوبة هنا.`)}</p>}
            <Panel title={tr('Income and expenses, last 12 months', 'الدخل والمصروفات في آخر 12 شهرًا')}>
                {data.months.some((m: Row) => m.income || m.expenses)
                    ? <Columns title={tr('Income and expenses by month', 'الدخل والمصروفات شهريًا')} series={[tr('Income', 'الدخل'), tr('Expenses', 'المصروفات')]} rows={data.months.map((m: Row) => ({ name: month(m.month), values: [m.income, m.expenses] }))} format={cash} />
                    : <Empty text={tr('Paid invoices and expenses draw this chart.', 'الفواتير المدفوعة والمصروفات ترسم هذا الشكل.')} action={<Button size="sm" onClick={() => go('invoices')}>{tr('Go to invoices', 'إلى الفواتير')}</Button>} />}
            </Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Cash forecast', 'توقع النقدية')} sub={tr('Sent invoices + open deals by their chance − usual monthly expenses.', 'الفواتير المرسلة + الصفقات المفتوحة حسب احتمالها − متوسط المصروفات الشهرية.')} bodyClassName="overflow-x-auto p-5">
                    <table className="w-full text-body-sm tabular-nums">
                        <thead><tr className="text-xs text-carbon-500"><td />{data.forecast.map((f: Row) => <th key={f.days} scope="col" className="pb-2 text-end font-medium">{tr(`${f.days} days`, `${f.days} يومًا`)}</th>)}</tr></thead>
                        <tbody>
                            {([['invoices', tr('Invoices', 'الفواتير')], ['deals', tr('Deals', 'الصفقات')], ['expenses', tr('Expenses', 'المصروفات')], ['net', tr('Net', 'الصافي')]] as const).map(([key, name]) => (
                                <tr key={key} className={cn('border-t border-carbon-100', key === 'net' && 'font-semibold')}>
                                    <th scope="row" className="py-2 text-start font-normal text-carbon-600">{name}</th>
                                    {data.forecast.map((f: Row) => <td key={f.days} className="py-2 ps-3 text-end">{cash(key === 'expenses' ? -f[key] : f[key])}</td>)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </Panel>
                <Panel title={tr('Where the money goes, last 90 days', 'أين تذهب الأموال، آخر 90 يومًا')}>
                    <Bars rows={data.categories.map((c: Row) => ({ ...c, text: cash(c.value) }))} empty={tr('No expenses in the last 90 days.', 'لا توجد مصروفات في آخر 90 يومًا.')} />
                </Panel>
            </div>
        </div>
    );
}

/** The invoice as the customer sees it. Printing gives a PDF. */
function Invoice({ row, onBack }: { row: Row; onBack: () => void }) {
    const { tr, money, day, label, num } = useWords();
    const org = useOrganization();
    const cash = (n: number) => money(n, row.currency);
    const print = () => {
        const page = window.open('', '_blank', 'width=800,height=900');
        const source = document.getElementById('invoice');
        if (!page || !source) return;
        const root = page.document.documentElement;
        root.lang = document.documentElement.lang;
        root.dir = document.documentElement.dir;
        page.document.title = `${tr('Invoice', 'فاتورة')} ${row.number}`;
        const style = page.document.createElement('style');
        style.textContent = 'body{font:14px/1.6 system-ui,sans-serif;color:#141414;padding:40px;max-width:760px;margin:auto}h2{font-size:26px;margin:0}table{width:100%;border-collapse:collapse;margin:28px 0}th,td{padding:10px 6px;border-bottom:1px solid #ddd;text-align:start}.e{text-align:end}dl{display:grid;grid-template-columns:auto auto;gap:4px 24px;justify-content:start}dd{margin:0}header{display:flex;justify-content:space-between;gap:24px}';
        page.document.head.append(style);
        page.document.body.append(page.document.importNode(source, true));
        page.focus();
        page.print();
    };
    return (
        <>
            <div className="flex items-start justify-between gap-3"><Back onClick={onBack} /><Button variant="secondary" size="sm" onClick={print}><Printer size={15} />{tr('Print or save as PDF', 'طباعة أو حفظ PDF')}</Button></div>
            <Panel bodyClassName="p-5 sm:p-8">
                <div id="invoice">
                    <header className="flex flex-wrap justify-between gap-6">
                        <div><h2 className="font-display text-2xl font-bold">{tr('Invoice', 'فاتورة')} #{row.number}</h2><p dir="auto" className="text-carbon-600">{org?.name}</p></div>
                        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-body-sm">
                            <dt className="text-carbon-500">{tr('Customer', 'العميل')}</dt><dd dir="auto" className="font-medium">{row.customer_name}</dd>
                            <dt className="text-carbon-500">{tr('Date', 'التاريخ')}</dt><dd>{day(row.issued_on)}</dd>
                            <dt className="text-carbon-500">{tr('Due', 'الاستحقاق')}</dt><dd>{day(row.due_on)}</dd>
                            <dt className="text-carbon-500">{tr('Status', 'الحالة')}</dt><dd>{label(STATUS, row.status)}</dd>
                        </dl>
                    </header>
                    <div className="relative mt-8 overflow-x-auto">
                        <table className="w-full text-body-sm">
                            <thead><tr className="border-b border-carbon-200 text-xs text-carbon-500"><th className="py-2 text-start font-medium">{tr('Description', 'الوصف')}</th><th className="e px-2 py-2 text-end font-medium">{tr('Qty', 'الكمية')}</th><th className="e px-2 py-2 text-end font-medium">{tr('Price', 'السعر')}</th><th className="e py-2 text-end font-medium">{tr('Total', 'الإجمالي')}</th></tr></thead>
                            <tbody>
                                {row.items.map((i: Row, n: number) => <tr key={n} className="border-b border-carbon-100 tabular-nums"><td dir="auto" className="py-2">{i.description}</td><td className="e px-2 py-2 text-end">{num(i.quantity, 2)}</td><td className="e px-2 py-2 text-end">{cash(i.unit_price)}</td><td className="e py-2 text-end">{cash(i.quantity * i.unit_price)}</td></tr>)}
                                <tr className="tabular-nums"><td colSpan={3} className="e pt-4 text-end text-carbon-500">{tr('Subtotal', 'المجموع')}</td><td className="e pt-4 text-end">{cash(row.subtotal)}</td></tr>
                                <tr className="tabular-nums"><td colSpan={3} className="e text-end text-carbon-500">{tr('Tax', 'الضريبة')} {num(row.tax_rate, 2)}%</td><td className="e text-end">{cash(row.tax)}</td></tr>
                                <tr className="text-body font-bold tabular-nums"><td colSpan={3} className="e py-2 text-end">{tr('Total', 'الإجمالي')}</td><td className="e py-2 text-end"><b>{cash(row.total)}</b></td></tr>
                            </tbody>
                        </table>
                    </div>
                    {row.notes && <p dir="auto" className="mt-6 whitespace-pre-wrap text-body-sm text-carbon-600">{row.notes}</p>}
                </div>
            </Panel>
        </>
    );
}

function Invoices({ settings }: { settings: Row | null }) {
    const { tr, money, day, label } = useWords();
    const { busy, run, notice } = useRun();
    const [open, setOpen] = useState<Row | null>(null);
    if (open) return <Invoice row={open} onBack={() => setOpen(null)} />;
    if (!settings) return <Loading />;
    const set = (r: Row, status: string, reload: () => void) => void run(r.id + status, () => post(`/api/finance/invoices/${r.id}/status`, { status })).then(reload);
    return (
        <Records
            resource="invoices" onOpen={setOpen} add={['New invoice', 'فاتورة جديدة']}
            defaults={{ tax_rate: settings.tax_rate, issued_on: isoToday(), due_on: isoToday(14) }}
            fields={[
                { name: 'contact_id', label: ['Customer', 'العميل'], type: 'ref', from: 'contacts', half: true },
                { name: 'customer_name', label: ['Or write a name', 'أو اكتب الاسم'], half: true },
                { name: 'items', label: ['Lines', 'البنود'], type: 'custom', render: (v, change) => <Lines value={v} onChange={change} /> },
                { name: 'tax_rate', label: ['Tax %', 'الضريبة %'], type: 'number' },
                { name: 'issued_on', label: ['Date', 'التاريخ'], type: 'date', half: true, required: true },
                { name: 'due_on', label: ['Due', 'الاستحقاق'], type: 'date', half: true, required: true },
                { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
            ]}
            empty={['No invoices yet. Write one here, or make it from a confirmed order.', 'لا توجد فواتير بعد. اكتب واحدة هنا، أو أنشئها من طلب مؤكد.']}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }]}
            canEdit={(r) => r.status === 'draft'} canDelete={(r) => r.status === 'draft'}
            columns={[
                { key: 'number', label: ['Invoice', 'الفاتورة'], render: (r) => `#${r.number}` },
                { key: 'customer_name', label: ['Customer', 'العميل'], render: (r) => <span dir="auto">{r.customer_name}</span> },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => (late(r) ? <Badge tone="bad">{tr('Overdue', 'متأخرة')}</Badge> : <Badge tone={TONE[r.status]}>{label(STATUS, r.status)}</Badge>) },
                { key: 'due_on', label: ['Due', 'الاستحقاق'], render: (r) => day(r.due_on) },
                { key: 'total', label: ['Total', 'الإجمالي'], end: true, render: (r) => money(r.total, r.currency) },
            ]}
            actions={(r, reload) => (
                <>
                    {r.status === 'draft' && <Button size="sm" loading={busy === `${r.id}sent`} onClick={() => set(r, 'sent', reload)}>{tr('Mark as sent', 'تم الإرسال')}</Button>}
                    {r.status === 'sent' && <Button size="sm" loading={busy === `${r.id}paid`} onClick={() => set(r, 'paid', reload)}>{tr('Mark as paid', 'تم الدفع')}</Button>}
                    {r.status === 'sent' && <Button size="sm" variant="ghost" loading={busy === `${r.id}void`} onClick={() => set(r, 'void', reload)}>{tr('Void', 'إلغاء')}</Button>}
                    {r.status === 'paid' && <Button size="sm" variant="ghost" loading={busy === `${r.id}sent`} onClick={() => set(r, 'sent', reload)}>{tr('Undo payment', 'تراجع عن الدفع')}</Button>}
                </>
            )}
        />
    );
}

const EXPENSE: Field[] = [
    { name: 'category', label: ['Category', 'التصنيف'], required: true, half: true, hint: ['For example rent, tools, ads.', 'مثل: إيجار، أدوات، إعلانات.'] },
    { name: 'amount', label: ['Amount', 'المبلغ'], type: 'number', required: true, half: true },
    { name: 'spent_on', label: ['Date', 'التاريخ'], type: 'date', required: true, half: true },
    { name: 'vendor', label: ['Paid to', 'المدفوع له'], half: true },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
];

/** Reads a CSV file as text; Arabic files from older Excel are not in UTF-8. */
export async function readCsv(file: File): Promise<string> {
    const bytes = await file.arrayBuffer();
    const [a, b] = new Uint8Array(bytes);
    // "Unicode text" from Excel.
    if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1256').decode(bytes);
    }
}

function Bank({ currency }: { currency: string }) {
    const { tr, money, day } = useWords();
    const { data, error, reload } = useApi<Row>('/api/finance/bank');
    const { busy, run, notice } = useRun();
    const dialogs = useDialogs();
    const load = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const r = await run('import', async () => post<Row>('/api/finance/bank/import', { csv: await readCsv(file) }));
        if (r) notice(tr(`${r.imported} lines added, ${r.repeated} already here, ${r.skipped} skipped.`, `أُضيفت ${r.imported} حركة، و${r.repeated} موجودة من قبل، وتم تخطي ${r.skipped}.`));
        reload();
    };
    const match = (line: Row, body: Row) => void run(line.id, () => post(`/api/finance/bank/${line.id}/match`, body)).then(reload);
    const choose = (line: Row) => {
        const same = data!.open_invoices.filter((i: Row) => i.total === line.amount);
        if (line.amount > 0 && !same.length) return dialogs.open(tr('Match to an invoice', 'مطابقة بفاتورة'), <p className="text-body-sm text-carbon-600">{tr('No sent invoice has this exact amount.', 'لا توجد فاتورة مرسلة بهذا المبلغ بالضبط.')}</p>);
        return dialogs.form(line.amount > 0 ? tr('Match to an invoice', 'مطابقة بفاتورة') : tr('Save as an expense', 'تسجيل كمصروف'), {
            fields: line.amount > 0
                ? [{ name: 'invoice_id', label: ['Invoice', 'الفاتورة'], type: 'select', options: same.map((i: Row) => [i.id, [`#${i.number} ${i.customer_name}`, `#${i.number} ${i.customer_name}`]] as const) }]
                : [{ name: 'category', label: ['Category', 'التصنيف'], required: true }],
            save: (body) => post(`/api/finance/bank/${line.id}/match`, body), onDone: reload,
        });
    };
    if (!data) return <Loading error={error} reload={reload} />;
    const open = data.lines.filter((l: Row) => !l.invoice_id && !l.expense_id).length;
    const upload = (
        <label className={cn('inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-carbon-900 px-4 text-sm font-semibold text-carbon-0 hover:bg-carbon-800', busy === 'import' && 'pointer-events-none opacity-50')}>
            <Landmark size={16} />{tr('Import statement (CSV)', 'استيراد كشف حساب (CSV)')}
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void load(e)} />
        </label>
    );
    if (!data.lines.length) return <Empty icon={<Landmark size={20} />} text={tr('Download your statement from the bank as CSV and import it. Each line is then matched to an invoice or an expense, so the books equal the bank.', 'نزّل كشف حسابك من البنك بصيغة CSV واستورده. تُطابَق كل حركة بفاتورة أو مصروف، فتتساوى دفاترك مع البنك.')} action={upload} />;
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-body-sm text-carbon-600">{open ? tr(`${open} lines still to match`, `${open} حركة بانتظار المطابقة`) : tr('Everything is matched.', 'كل الحركات مطابقة.')}</p>
                {upload}
            </div>
            <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">
                {data.lines.map((l: Row) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 text-body-sm">
                        <div className="min-w-0 flex-1 basis-48"><p dir="auto" className="font-medium [overflow-wrap:anywhere]">{l.description}</p><p className="text-xs text-carbon-500">{day(l.booked_on)}</p></div>
                        <span className={cn('font-semibold tabular-nums', l.amount > 0 && 'text-success')}>{money(l.amount, currency)}</span>
                        {l.invoice_id || l.expense_id ? (
                            <span className="flex items-center gap-1"><Badge tone="good">{l.invoice_id ? tr('Invoice', 'فاتورة') : tr('Expense', 'مصروف')}</Badge><Button size="sm" variant="ghost" loading={busy === l.id} onClick={() => void run(l.id, () => post(`/api/finance/bank/${l.id}/unmatch`)).then(reload)}>{tr('Unmatch', 'إلغاء المطابقة')}</Button></span>
                        ) : (
                            <span className="flex flex-wrap items-center gap-1">
                                {l.suggestion && <Button size="sm" loading={busy === l.id} onClick={() => match(l, l.suggestion.invoice_id ? { invoice_id: l.suggestion.invoice_id } : { expense_id: l.suggestion.expense_id })}><span dir="auto" className="max-w-48 truncate">{tr('Match:', 'مطابقة:')} {l.suggestion.label}</span></Button>}
                                <Button size="sm" variant="secondary" onClick={() => choose(l)}>{l.amount > 0 ? tr('Choose invoice', 'اختر فاتورة') : tr('New expense', 'مصروف جديد')}</Button>
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}

export default function Finance() {
    const { money, day } = useWords();
    return (
        <Section admin module="finance" tabs={[{ key: 'overview', label: ['Overview', 'نظرة عامة'] }, { key: 'invoices', label: ['Invoices', 'الفواتير'] }, { key: 'expenses', label: ['Expenses', 'المصروفات'] }, { key: 'bank', label: ['Bank', 'البنك'] }]}>
            {(tab, go) => <Body tab={tab} go={go} money={money} day={day} />}
        </Section>
    );
}

function Body({ tab, go, money, day }: { tab: string; go: (tab: string) => void; money: (n: number, c?: string) => string; day: (d: string) => string }) {
    const { settings, currency } = useSettings();
    if (tab === 'overview') return <Overview go={go} />;
    if (tab === 'invoices') return <Invoices settings={settings} />;
    if (tab === 'bank') return <Bank currency={currency} />;
    return (
        <Records
            resource="expenses" fields={EXPENSE} defaults={{ spent_on: isoToday() }} add={['Add an expense', 'إضافة مصروف']}
            empty={['No expenses yet. Add them here or from the bank statement; salaries come from HR.', 'لا توجد مصروفات بعد. أضفها هنا أو من كشف البنك، والرواتب تأتي من الموارد البشرية.']}
            columns={[
                { key: 'category', label: ['Category', 'التصنيف'] },
                { key: 'vendor', label: ['Paid to', 'المدفوع له'], render: (r) => <span dir="auto">{r.vendor ?? '—'}</span> },
                { key: 'spent_on', label: ['Date', 'التاريخ'], render: (r) => day(r.spent_on) },
                { key: 'amount', label: ['Amount', 'المبلغ'], end: true, render: (r) => money(r.amount, currency) },
            ]}
        />
    );
}
