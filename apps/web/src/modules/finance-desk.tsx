'use client';

/** The desk of Finance: a bill in one line, a payment without a bill, the ledger, the numbers, the assistant and the settings. */
import { Select } from '@components/Controls';
import axios from 'axios';
import { FileText, HandCoins, LineChart, ScrollText, SearchCheck, TrendingUp, Zap } from 'lucide-react';
import { ReactNode, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Bars, Empty, Form, inputClass, isoToday, Loading, Option, Records, Row, useApi, useDialogs, useRun, useWords } from './kit';
import { finance, useFinance } from './finance-invoice';
import { aiNote } from './leads';

/** Bill somebody by name and total, or find the invoice a payment belongs to. */
export function Shortcuts({ reload, onOpen }: { reload: () => void; onOpen: (id: string) => void }) {
    const { tr, money } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const quick = () => dialogs.form(tr('Quick invoice', 'فاتورة سريعة'), {
        submit: tr('Create', 'إنشاء'), initial: { due_date: isoToday(14) },
        fields: [
            { name: 'customer_name', label: ['Customer name', 'اسم العميل'], required: true, hint: ['Added to your customers if nobody has this name.', 'يُضاف إلى عملائك إن لم يكن موجودًا.'] },
            { name: 'total', label: ['Total', 'الإجمالي'], type: 'number', required: true, half: true }, { name: 'due_date', label: ['Due', 'الاستحقاق'], type: 'date', half: true },
            { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: [['draft', ['Draft', 'مسودة']], ['sent', ['Sent', 'مرسلة']], ['paid', ['Paid', 'مدفوعة']], ['overdue', ['Overdue', 'متأخرة']]] },
        ],
        save: (body) => finance('create_quick_invoice', body), onDone: reload,
    });
    const candidates = (r: Row, amount: number, reference?: string) => dialogs.open(tr('Which invoice is it?', 'أي فاتورة هي؟'), (
        <div className="space-y-3">
            <p className="text-body-sm text-carbon-600">{r.candidates.length ? r.overpayment ? tr('The payment is more than what is left on the closest invoice. Choose where it goes.', 'الدفعة أكبر من المتبقي على أقرب فاتورة. اختر أين تُسجل.') : tr('No invoice is a sure match. Choose the right one.', 'لا توجد مطابقة مؤكدة. اختر الفاتورة الصحيحة.') : tr('No open invoice to match with.', 'لا توجد فاتورة مفتوحة للمطابقة.')}</p>
            <ul className="space-y-2">{r.candidates.map((c: Row) => (
                <li key={c.invoice_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-carbon-50 p-3 text-body-sm">
                    <span className="min-w-0"><b>#{c.number}</b> <span dir="auto">{c.customer_name}</span><span className="block text-xs tabular-nums text-carbon-500">{tr('Left to pay', 'المتبقي')} {money(c.left, c.currency)} · {Math.round(c.score * 100)}%</span></span>
                    <Choose work={() => finance('record_payment', { invoice_id: c.invoice_id, amount, reference, payment_method: 'online', allow_overpayment: amount > c.left })} done={() => { dialogs.close(); notice(tr('The payment was recorded.', 'سُجلت الدفعة.')); reload(); }} />
                </li>
            ))}</ul>
        </div>
    ));
    const match = () => dialogs.form(tr('Match a payment', 'مطابقة دفعة'), {
        submit: tr('Find the invoice', 'ابحث عن الفاتورة'),
        fields: [
            { name: 'amount', label: ['Amount received', 'المبلغ المستلم'], type: 'number', required: true, half: true }, { name: 'reference', label: ['Reference', 'المرجع'], half: true, hint: ['For example the invoice number the customer wrote.', 'مثل رقم الفاتورة الذي كتبه العميل.'] },
            { name: 'customer_id', label: ['Customer', 'العميل'], type: 'ref', from: 'contacts' },
        ],
        save: async (body) => ({ ...(await finance('reconcile_payment', body)), body }),
        onDone: (r: Row) => {
            reload();
            if (!r.matched) return candidates(r, Number(r.body.amount), r.body.reference);
            notice(tr(`The payment was recorded on ${r.name}.`, `سُجلت الدفعة على الفاتورة ${r.name}.`));
            onOpen(r.invoice_id);
        },
    });
    return <><Button variant="secondary" onClick={match}><SearchCheck size={16} />{tr('Match a payment', 'مطابقة دفعة')}</Button><Button variant="secondary" onClick={quick}><Zap size={16} />{tr('Quick invoice', 'فاتورة سريعة')}</Button></>;
}

function Choose({ work, done }: { work: () => Promise<unknown>; done: () => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    return <Button size="sm" loading={busy === 'choose'} onClick={() => void run('choose', work).then((r) => r && done())}>{tr('This one', 'هذه')}</Button>;
}

const KINDS: readonly Option[] = [['income', ['Money in', 'وارد']], ['expense', ['Money out', 'صادر']], ['credit_note', ['Credit note', 'إشعار دائن']]];

/** Every movement of money, newest first. */
export function Ledger({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr, money, day, label } = useWords();
    const { data, error, reload } = useApi<Row>('/api/finance/ledger');
    const [kind, setKind] = useState('');
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.lines.length) return <Empty icon={<ScrollText size={20} />} text={tr('Payments, expenses and credit notes are listed here as they happen.', 'تظهر هنا الدفعات والمصروفات والإشعارات الدائنة فور حدوثها.')} />;
    const rows = data.lines.filter((l: Row) => !kind || l.type === kind);
    return (
        <div className="space-y-4">
            <Select aria-label={tr('Type', 'النوع')} value={kind} onChange={(e) => setKind(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('Everything', 'الكل')}</option>{KINDS.map(([v]) => <option key={v} value={v}>{label(KINDS, v)}</option>)}</Select>
            <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">
                {rows.map((l: Row) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 text-body-sm">
                        <div className="min-w-0 flex-1 basis-40">
                            <p dir="auto" className="font-medium [overflow-wrap:anywhere]">{l.who ?? '—'}</p>
                            <p className="text-xs text-carbon-500">{day(l.on)} · {l.type === 'expense' ? <span dir="auto">{l.category}</span> : l.category === 'Order' ? tr('Order', 'الطلب') : tr('Invoice', 'فاتورة')} {l.invoice_id ? <button type="button" className="underline underline-offset-2" onClick={() => onOpen(l.invoice_id)}>{l.reference}</button> : l.reference}</p>
                        </div>
                        <Badge tone={l.type === 'income' ? 'good' : l.type === 'expense' ? 'neutral' : 'warn'}>{label(KINDS, l.type)}</Badge>
                        <span className={cn('font-semibold tabular-nums', l.type === 'income' && 'text-success')}>{money(l.type === 'income' ? l.amount : -l.amount, l.currency)}</span>
                    </li>
                ))}
            </ul>
            {!rows.length && <p className="text-body-sm text-carbon-500">{tr('Nothing of this kind.', 'لا شيء من هذا النوع.')}</p>}
        </div>
    );
}

/** How fast money comes in, and who brings it. */
export function KeyFigures() {
    const { tr, money, num } = useWords();
    const { data: k, error, reload } = useFinance('get_financial_kpis', {});
    const [period, setPeriod] = useState('month');
    const { data: r } = useFinance('get_revenue_report', { period });
    if (!k) return <Loading error={error} reload={reload} />;
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('Days until paid', 'أيام حتى السداد')} value={num(k.dso_days, 1)} hint={tr('On average, from the date of the invoice', 'في المتوسط من تاريخ الفاتورة')} />
                <KpiCard accent="neutral" label={tr('Collected', 'نسبة التحصيل')} value={`${num(k.collection_rate * 100, 1)}%`} hint={tr('Of everything that was billed', 'من كل ما تمت فوترته')} />
                <KpiCard accent="neutral" label={tr('Repeating each month', 'دخل متكرر شهريًا')} value={money(k.mrr, k.currency)} hint={tr('From repeating invoices', 'من الفواتير المتكررة')} />
                <KpiCard accent="neutral" label={tr('Still owed to you', 'مستحق لك')} value={money(k.outstanding, k.currency)} />
            </div>
            <Panel title={tr('Best customers', 'أفضل العملاء')} sub={r ? tr(`${num(r.invoice_count)} invoices, ${money(r.net_income, r.currency)} after refunds`, `${num(r.invoice_count)} فاتورة، ${money(r.net_income, r.currency)} بعد المسترد`) : undefined} action={<Select aria-label={tr('Period', 'الفترة')} value={period} onChange={(e) => setPeriod(e.target.value)} className={cn(inputClass, 'h-9 w-auto')}><option value="month">{tr('This month', 'هذا الشهر')}</option><option value="quarter">{tr('This quarter', 'هذا الربع')}</option><option value="year">{tr('This year', 'هذه السنة')}</option></Select>}>
                {!r ? <Loading /> : <Bars rows={r.by_client.slice(0, 10).map((c: Row) => ({ name: c.name, value: c.amount, text: money(c.amount, r.currency) }))} empty={tr('Nobody paid in this period.', 'لم يدفع أحد في هذه الفترة.')} />}
            </Panel>
        </div>
    );
}

const TASKS = [
    ['analyze_finances', LineChart, ['Look at my finances', 'حلل ماليتي'], ['What the numbers say, and what to do about it.', 'ما تقوله الأرقام وما الذي يجب فعله.']],
    ['ai_collection_suggestions', HandCoins, ['What to do about late invoices', 'ماذا أفعل بالفواتير المتأخرة'], ['The next step for each one.', 'الخطوة التالية لكل فاتورة.']],
    ['forecast_cashflow', TrendingUp, ['Forecast the cash', 'توقع النقدية'], ['What may come in, at best and at worst.', 'ما قد يدخل في أفضل الأحوال وأسوئها.']],
    ['generate_invoice', FileText, ['Draft an invoice', 'اكتب مسودة فاتورة'], ['Describe the work, and get its lines.', 'صف العمل واحصل على بنوده.']],
    ['generate_summary', ScrollText, ['Write a summary', 'اكتب ملخصًا'], ['A text to share with a partner or an accountant.', 'نص تشاركه مع شريك أو محاسب.']],
    ['detect_finance_anomaly', SearchCheck, ['Look for odd invoices', 'ابحث عن فواتير غريبة'], ['Doubles and unusual totals of the last 30 days.', 'المكررة وذات المبالغ غير المعتادة في آخر 30 يومًا.']],
] as const;
/** These two talk to the AI service; the others only count. */
const BRIEF = 'generate_invoice';

function Bullets({ title, items }: { title: string; items?: ReactNode[] }) {
    if (!items?.length) return null;
    return <div className="space-y-1"><h3 className="text-xs font-semibold text-carbon-500">{title}</h3><ul dir="auto" className="list-disc space-y-1 ps-5 text-body-sm text-carbon-700 [overflow-wrap:anywhere]">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>;
}

export function Assistant({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr, say, money, num, lang } = useWords();
    const { busy, run, notice } = useRun();
    const [task, setTask] = useState<(typeof TASKS)[number][0]>('analyze_finances');
    const [answers, setAnswers] = useState<Record<string, Row>>({});
    const [brief, setBrief] = useState('');
    const [customer, setCustomer] = useState('');
    const [, , title, blurb] = TASKS.find(([key]) => key === task)!;
    const r = answers[task];
    const ask = () => run(task, () => finance(task, { ...(task === 'forecast_cashflow' ? { horizon_days: 90 } : task === 'ai_collection_suggestions' || task === 'detect_finance_anomaly' ? {} : { language: lang }), ...(task === BRIEF ? { items: brief, customer_name: customer } : {}) })).then((a) => a && setAnswers((s) => ({ ...s, [task]: a })));
    const keep = () => run('keep', () => finance('create_invoice', { customer_name: customer, items: r.line_items, notes: r.smart_notes || undefined })).then((a) => { if (a) { notice(tr('The draft is in Invoices.', 'المسودة موجودة في الفواتير.')); onOpen(a.id); } });
    const link = (id: string, text: ReactNode) => <button type="button" className="font-medium underline underline-offset-2" onClick={() => onOpen(id)}>{text}</button>;
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
            <div role="group" aria-label={tr('What to ask', 'ماذا تسأل')} className="flex flex-col gap-1">
                {TASKS.map(([key, Icon, name]) => <button key={key} type="button" aria-pressed={key === task} onClick={() => setTask(key)} className={cn('flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-start text-body-sm', key === task ? 'bg-carbon-100 font-semibold text-carbon-900' : 'text-carbon-600 hover:bg-carbon-50')}><Icon size={16} className="shrink-0" />{say(name)}</button>)}
            </div>
            <Panel title={say(title)} sub={say(blurb)}>
                <div className="space-y-5">
                    {task === BRIEF && (
                        <div className="space-y-3">
                            <input dir="auto" aria-label={tr('Customer name', 'اسم العميل')} placeholder={tr('Customer name', 'اسم العميل')} value={customer} onChange={(e) => setCustomer(e.target.value)} className={cn(inputClass, 'h-10')} />
                            <textarea dir="auto" rows={3} aria-label={tr('What did you do, and for how much?', 'ما الذي قمت به وبكم؟')} placeholder={tr('What did you do, and for how much?', 'ما الذي قمت به وبكم؟')} value={brief} onChange={(e) => setBrief(e.target.value)} className={cn(inputClass, 'py-2')} />
                        </div>
                    )}
                    <Button loading={busy === task} disabled={task === BRIEF && !brief.trim()} onClick={() => void ask()}>{r ? tr('Ask again', 'اسأل مرة أخرى') : tr('Ask', 'اسأل')}</Button>
                    {r?.ai_failure && <p role="status" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm">{aiNote(tr, r)}</p>}
                    {r && task === 'analyze_finances' && <><Bullets title={tr('What stands out', 'ما يلفت النظر')} items={r.insights} /><Bullets title={tr('Recommended', 'التوصيات')} items={r.recommendations} />{r.revenue_forecast && <p dir="auto" className="text-body-sm text-carbon-700">{r.revenue_forecast}</p>}</>}
                    {r?.suggestions && (r.suggestions.length ? <ul className="divide-y divide-carbon-100 text-body-sm">{r.suggestions.map((s: Row) => <li key={s.invoice_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span className="min-w-0">{link(s.invoice_id, `#${s.number}`)} <span dir="auto">{s.customer_name}</span><span className="block text-xs text-carbon-500">{tr(`${s.days_overdue} days late`, `متأخر ${s.days_overdue} يومًا`)} · {money(s.left, s.currency)}</span></span><Badge tone={s.action === 'escalate_to_ops' ? 'bad' : 'info'}>{s.action === 'escalate_to_ops' ? tr('Hand to operations', 'تحويل إلى العمليات') : tr('Send a reminder', 'إرسال تذكير')}</Badge></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('No late invoices.', 'لا توجد فواتير متأخرة.')}</p>)}
                    {r?.scenarios && <>
                        <Bars rows={([['best', tr('At best', 'أفضل الأحوال')], ['likely', tr('Likely', 'المرجح')], ['worst', tr('At worst', 'أسوأ الأحوال')]] as const).map(([key, name]) => ({ name, value: r.scenarios[key], text: money(r.scenarios[key], r.currency) }))} empty={tr('Nobody owes you anything.', 'لا توجد مستحقات على العملاء.')} />
                        <ul className="divide-y divide-carbon-100 text-body-sm tabular-nums">{r.projected_balance.map((p: Row) => <li key={p.days} className="flex justify-between gap-3 py-2"><span>{tr(`In ${p.days} days`, `خلال ${p.days} يومًا`)}</span><span className={cn('font-medium', p.net < 0 && 'text-error')}>{money(p.net, r.currency)}</span></li>)}</ul>
                    </>}
                    {r?.line_items && !r.ai_failure && <>
                        {r.invoice_text && <p dir="auto" className="whitespace-pre-line text-body-sm">{r.invoice_text}</p>}
                        <ul className="divide-y divide-carbon-100 text-body-sm">{r.line_items.map((l: Row, i: number) => <li key={i} className="flex justify-between gap-3 py-2"><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{l.description}</span><span className="shrink-0 tabular-nums">{num(l.quantity, 2)} × {num(l.unit_price, 2)}</span></li>)}</ul>
                        <div className="flex flex-wrap items-center justify-between gap-3"><b className="tabular-nums">{tr('Total', 'الإجمالي')} {num(r.total_amount, 2)}</b><Button size="sm" loading={busy === 'keep'} disabled={!r.line_items.length || !customer.trim()} onClick={() => void keep()}>{tr('Save as a draft', 'حفظ كمسودة')}</Button></div>
                    </>}
                    {r?.summary && <p dir="auto" className="whitespace-pre-line text-body-sm leading-relaxed text-carbon-800">{r.summary}</p>}
                    {r?.anomalies && (r.anomalies.length ? <ul className="divide-y divide-carbon-100 text-body-sm">{r.anomalies.map((a: Row, i: number) => <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span>{link(a.ref, `#${a.number}`)} · {a.type === 'duplicate' ? tr(`Same customer and total as #${a.twin}`, `نفس العميل والمبلغ في #${a.twin}`) : tr('More than three times the usual', 'أكثر من ثلاثة أضعاف المعتاد')}</span><Badge tone={a.severity === 'medium' ? 'warn' : 'neutral'}>{a.severity === 'medium' ? tr('Check it', 'راجعها') : tr('Low', 'منخفضة')}</Badge></li>)}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing looks odd.', 'لا شيء غريب.')}</p>)}
                </div>
            </Panel>
        </div>
    );
}

/** The taxes of each place, and what Finance may do without being asked. */
export function FinanceSettings({ settings, reload }: { settings: Row | null; reload: () => void }) {
    const { tr } = useWords();
    const { notice } = useRun();
    if (!settings) return <Loading />;
    return (
        <div className="space-y-5">
            <Panel className="max-w-2xl" title={tr('Invoices', 'الفواتير')}>
                <Form
                    keepEmpty initial={settings}
                    fields={[
                        { name: 'company_address', label: ['Address on the invoice', 'العنوان على الفاتورة'], type: 'textarea', rows: 2 },
                        { name: 'finance_auto_send', label: ['Send invoices made by themselves to the customer', 'إرسال الفواتير التلقائية إلى العميل'], type: 'switch', hint: ['Repeating invoices and those of orders. Without this they are only marked as sent.', 'الفواتير المتكررة وفواتير الطلبات. بدون ذلك تُعتبر مرسلة فقط دون مراسلة العميل.'] },
                        { name: 'finance_auto_remind', label: ['Remind customers by itself', 'تذكير العملاء تلقائيًا'], type: 'switch', hint: ['From a week before the due date, at most once in 3 days. Disputed invoices and kept promises are left alone.', 'من أسبوع قبل الاستحقاق، مرة كل 3 أيام على الأكثر. لا يشمل الفواتير المعترض عليها ولا من وعد بالسداد.'] },
                    ]}
                    save={(body) => axios.put('/api/business-settings', body)} onDone={() => { notice(tr('Saved.', 'تم الحفظ.')); reload(); }}
                />
            </Panel>
            <section className="space-y-3">
                <h2 className="font-display text-lg font-bold">{tr('Tax by place', 'الضريبة حسب المنطقة')}</h2>
                <Records
                    resource="tax_rates" add={['Add a place', 'إضافة منطقة']} empty={['Sell to more than one place? Write the tax of each, and choose it on the invoice.', 'تبيع لأكثر من منطقة؟ اكتب ضريبة كل منها واخترها في الفاتورة.']}
                    fields={[{ name: 'region', label: ['Place', 'المنطقة'], required: true, half: true, hint: ['For example EG or Dubai.', 'مثل: مصر أو دبي.'] }, { name: 'rate', label: ['Tax %', 'الضريبة %'], type: 'number', required: true, half: true }, { name: 'label', label: ['Name of the tax', 'اسم الضريبة'] }]}
                    columns={[{ key: 'region', label: ['Place', 'المنطقة'] }, { key: 'label', label: ['Name of the tax', 'اسم الضريبة'], render: (r) => <span dir="auto">{r.label ?? '—'}</span> }, { key: 'rate', label: ['Tax %', 'الضريبة %'], end: true, render: (r) => `${r.rate}%` }]}
                />
            </section>
        </div>
    );
}
