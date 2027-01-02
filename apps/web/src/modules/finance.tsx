'use client';

import { askFirst } from '@components/UI/Ask';
import { AlertTriangle, ArrowDownUp, Landmark, TrendingUp, Wallet } from 'lucide-react';
import axios from 'axios';
import { useSearchParams } from 'next/navigation';
import { ChangeEvent, useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Track } from '@components/Scene';
import { useItems } from '@/scenes/rows';
import { MoneyScene } from '@/scenes/finance';
import { cn } from '@/lib/utils';
import { Badge, Bars, Columns, Empty, Field, isoToday, Loading, post, Records, Row, Section, useApi, useDialogs, useIsManager, useRun, useWords } from './kit';
import { readCsv } from './csv';
import { Collections } from './collections';
import { Assistant, FinanceSettings, Ledger, Shortcuts } from './finance-desk';
import { Invoice, invoiceFields, StateBadge, STATUS } from './finance-invoice';
import { Budgets, Recurring, Reports } from './finance-more';
import { useSettings } from './shared';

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
            <MoneyScene data={data} go={go}>
            <div className="space-y-5">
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
            </MoneyScene>
        </div>
    );
}

function Invoices({ settings, wanted: asked, onShown }: { settings: Row | null; /** Opened from another tab. */ wanted: string | null; onShown: () => void }) {
    const { tr, money, day } = useWords();
    const of = useItems(settings?.currency);
    const { busy, run } = useRun();
    const [open, setOpen] = useState<Row | null>(null);
    const { data: places } = useApi<Row>('/api/records/tax_rates?all=1');
    const show = (id: string) => void run('open', () => axios.get<Row>(`/api/records/invoices/${encodeURIComponent(id)}`)).then((r) => r && setOpen(r.data));
    // An order points at its invoice with ?invoice=…
    useEffect(() => {
        const wanted = asked ?? new URLSearchParams(window.location.search).get('invoice');
        if (!wanted) return;
        history.replaceState(null, '', `${window.location.pathname}#invoices`);
        onShown();
        show(wanted);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    if (open) return <Invoice row={open} onBack={() => setOpen(null)} />;
    if (!settings || !places) return <Loading />;
    const ask = (r: Row, status: string) => {
        const name = `#${r.number}`;
        const sum = money(r.total, r.currency);
        if (status === 'void') return askFirst({ title: tr(`Void invoice ${name}?`, `إلغاء الفاتورة ${name}؟`), text: tr(`The ${sum} is no longer owed. A void invoice cannot be opened again.`, `لن يكون مبلغ ${sum} مستحقًا، ولا يمكن إعادة فتح فاتورة ملغاة.`), action: tr('Void it', 'إلغاء الفاتورة') });
        if (status === 'paid') return askFirst({ title: tr(`Is invoice ${name} paid?`, `هل دُفعت الفاتورة ${name}؟`), text: tr(`${sum} is recorded as received from ${r.customer_name}.`, `يُسجَّل استلام ${sum} من ${r.customer_name}.`), action: tr('Yes, it is paid', 'نعم، دُفعت'), calm: true });
        if (r.status === 'paid') return askFirst({ title: tr(`Undo the payment of ${name}?`, `التراجع عن دفع ${name}؟`), text: tr(`${sum} goes back to what is owed and leaves the income.`, `يعود مبلغ ${sum} إلى المستحقات ويخرج من الدخل.`), action: tr('Undo it', 'تراجع') });
        return askFirst({ title: tr(`Was invoice ${name} sent?`, `هل أُرسلت الفاتورة ${name}؟`), text: tr(`It counts as owed from now on and can no longer be edited. This does not message ${r.customer_name}.`, `تُحسب من الآن ضمن المستحقات ولا يمكن تعديلها. هذا لا يرسل رسالة إلى ${r.customer_name}.`), action: tr('Yes, it was sent', 'نعم، أُرسلت'), calm: true });
    };
    const set = async (r: Row, status: string, reload: () => void) => await ask(r, status) && void run(r.id + status, () => post(`/api/finance/invoices/${r.id}/status`, { status })).then(reload);
    return (
        <Records
            resource="invoices" onOpen={setOpen} add={['New invoice', 'فاتورة جديدة']} toolbar={(reload) => <Shortcuts reload={reload} onOpen={show} />}
            defaults={{ tax_rate: settings.tax_rate, currency: settings.currency, issued_on: isoToday(), due_on: isoToday(14) }}
            fields={invoiceFields(settings, places.data)}
            empty={['No invoices yet. Write one here, or make it from an order.', 'لا توجد فواتير بعد. اكتب واحدة هنا، أو أنشئها من طلب.']}
            filters={[{ name: 'status', label: ['Status', 'الحالة'], options: STATUS }]}
            canEdit={(r) => r.status === 'draft' && !r.order_id} canDelete={(r) => r.status === 'draft' && !(r.paid_amount > 0)}
            columns={[
                { key: 'number', label: ['Invoice', 'الفاتورة'], render: (r) => `#${r.number}` },
                { key: 'customer_name', label: ['Customer', 'العميل'], render: (r) => <span dir="auto">{r.customer_name}</span> },
                { key: 'status', label: ['Status', 'الحالة'], render: (r) => <StateBadge row={r} /> },
                { key: 'due_on', label: ['Due', 'الاستحقاق'], render: (r) => day(r.due_on) },
                { key: 'total', label: ['Total', 'الإجمالي'], end: true, render: (r) => money(r.total, r.currency) },
            ]}
            scene={{
                id: 'invoices', label: ['invoices from draft to paid', 'الفواتير من المسودة إلى السداد'], eyebrow: ['Invoice', 'الفاتورة'], item: of.invoices,
                draw: ({ items, rows, picked, onPick }) => {
                    const stop = (id: string, title: string, is: (r: Row, late: boolean) => boolean) => {
                        const at = rows.map((r, i) => is(r, items[i].tone === 'bad') ? i : -1).filter((i) => i >= 0);
                        const coins = [...new Set(at.map((i) => rows[i].currency))];
                        return { id, title, items: at.map((i) => items[i]), value: coins.length === 1 ? money(at.reduce((s, i) => s + Number(rows[i].total), 0), coins[0]) : undefined };
                    };
                    return (
                        <Track
                            picked={picked} onPick={onPick} none={tr('None here.', 'لا شيء هنا.')}
                            stops={[stop('draft', tr('Draft', 'مسودة'), (r) => r.status === 'draft'), stop('sent', tr('Sent', 'مرسلة'), (r, late) => r.status === 'sent' && !late), stop('late', tr('Late', 'متأخرة'), (_, late) => late), stop('paid', tr('Paid', 'مدفوعة'), (r) => r.status === 'paid'), ...(rows.some((r) => r.status === 'void') ? [stop('void', tr('Void', 'ملغاة'), (r) => r.status === 'void')] : [])]}
                        />
                    );
                },
            }}
            actions={(r, reload) => (
                <>
                    {r.status === 'draft' && <Button size="sm" loading={busy === `${r.id}sent`} onClick={() => void set(r, 'sent', reload)}>{tr('Mark as sent', 'تم الإرسال')}</Button>}
                    {r.status === 'sent' && <Button size="sm" loading={busy === `${r.id}paid`} onClick={() => void set(r, 'paid', reload)}>{tr('Mark as paid', 'تم الدفع')}</Button>}
                    {r.status === 'sent' && !r.paid_amount && <Button size="sm" variant="ghost" loading={busy === `${r.id}void`} onClick={() => void set(r, 'void', reload)}>{tr('Void', 'إلغاء')}</Button>}
                    {r.status === 'paid' && !r.credited && <Button size="sm" variant="ghost" loading={busy === `${r.id}sent`} onClick={() => void set(r, 'sent', reload)}>{tr('Undo payment', 'تراجع عن الدفع')}</Button>}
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
    { name: 'payment_method', label: ['Paid by', 'طريقة الدفع'], type: 'select', half: true, options: [['', ['Not said', 'غير محددة']], ['cash', ['Cash', 'نقدي']], ['bank', ['Bank transfer', 'تحويل بنكي']], ['card', ['Card', 'بطاقة']], ['wallet', ['Mobile wallet', 'محفظة إلكترونية']], ['other', ['Other', 'أخرى']]] },
    { name: 'attachment_url', label: ['Link to the receipt', 'رابط الإيصال'], type: 'url', half: true },
    { name: 'recurring', label: ['This one comes back', 'هذا المصروف يتكرر'], type: 'switch' },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 },
];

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
    const isManager = useIsManager();
    // Read by the router: while a link is being followed, the window still shows the old address.
    const search = useSearchParams();
    const [linked] = useState(() => (search.get('case') ? 'collections' : search.get('invoice') ? 'invoices' : undefined));
    return (
        <Section
            admin={!isManager} module="finance" start={linked} wide={['overview', 'invoices']}
            tabs={[
                { key: 'overview', label: ['Overview', 'نظرة عامة'], admin: true }, { key: 'invoices', label: ['Invoices', 'الفواتير'], admin: true }, { key: 'collections', label: ['Collections', 'التحصيل'] }, { key: 'expenses', label: ['Expenses', 'المصروفات'], admin: true },
                { key: 'bank', label: ['Bank', 'البنك'], admin: true }, { key: 'ledger', label: ['Ledger', 'دفتر الحركات'], admin: true }, { key: 'recurring', label: ['Repeating', 'المتكررة'], admin: true }, { key: 'budgets', label: ['Budgets', 'الميزانيات'], admin: true },
                { key: 'reports', label: ['Reports', 'التقارير'], admin: true }, { key: 'assistant', label: ['Assistant', 'المساعد'], admin: true }, { key: 'settings', label: ['Settings', 'الإعدادات'], admin: true },
            ]}
        >
            {(tab, go) => (tab === 'collections' ? <Collections /> : <Body tab={tab} go={go} money={money} day={day} />)}
        </Section>
    );
}

function Body({ tab, go, money, day }: { tab: string; go: (tab: string) => void; money: (n: number, c?: string) => string; day: (d: string) => string }) {
    const { settings, currency, reload } = useSettings();
    const [wanted, setWanted] = useState<string | null>(null);
    const open = (id: string) => { setWanted(id); go('invoices'); };
    if (tab === 'overview') return <Overview go={go} />;
    if (tab === 'invoices') return <Invoices settings={settings} wanted={wanted} onShown={() => setWanted(null)} />;
    if (tab === 'ledger') return <Ledger onOpen={open} />;
    if (tab === 'assistant') return <Assistant onOpen={open} />;
    if (tab === 'settings') return <FinanceSettings settings={settings} reload={reload} />;
    if (tab === 'bank') return <Bank currency={currency} />;
    if (tab === 'recurring') return <Recurring settings={settings} />;
    if (tab === 'budgets') return <Budgets currency={currency} />;
    if (tab === 'reports') return <Reports />;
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
