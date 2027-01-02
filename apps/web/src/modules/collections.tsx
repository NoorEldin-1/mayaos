'use client';

/** Late invoices, one case each: who to talk to first, what was said, and what was agreed. */
import { Select, TextArea } from '@components/Controls';
import { HandCoins } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Back, Badge, Empty, inputClass, isoToday, Loading, Option, post, Row, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { heldBack, PLAN } from './finance-invoice';
import { aiNote } from './leads';
import { useAction } from './products/list';

const collect = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/collections/run', { action, input });

const STATUS: readonly Option[] = [
    ['pending', ['New', 'جديدة']], ['reminder_sent', ['Reminded', 'تم التذكير']], ['follow_up', ['Follow up', 'تحتاج متابعة']], ['overdue', ['Very late', 'متأخرة جدًا']], ['escalated', ['With operations', 'لدى العمليات']], ['legal', ['Legal', 'قانونية']],
    ['disputed', ['Disputed', 'معترض عليها']], ['paid', ['Paid', 'مدفوعة']], ['closed', ['Closed', 'مغلقة']], ['written_off', ['Written off', 'معدومة']],
];
const TONE: Record<string, Tone> = { pending: 'neutral', reminder_sent: 'info', follow_up: 'warn', overdue: 'bad', escalated: 'warn', legal: 'bad', disputed: 'warn', paid: 'good', closed: 'neutral', written_off: 'bad' };
const RISK: Record<string, [Option[1], Tone]> = { low: [['Low risk', 'خطر منخفض'], 'good'], medium: [['Medium risk', 'خطر متوسط'], 'warn'], high: [['High risk', 'خطر مرتفع'], 'bad'], critical: [['Critical risk', 'خطر حرج'], 'bad'] };
const PROMISE: readonly Option[] = [['open', ['Waiting', 'منتظر']], ['active', ['Waiting', 'منتظر']], ['kept', ['Kept', 'تم الوفاء']], ['partial', ['Partly kept', 'وفاء جزئي']], ['broken', ['Broken', 'لم يُوفَ به']], ['replaced', ['Replaced', 'استُبدل']]];
const OFFER: readonly Option[] = [['active', ['Open', 'مفتوح']], ['accepted', ['Accepted', 'مقبول']], ['expired', ['Ended', 'انتهى']], ['withdrawn', ['Withdrawn', 'مسحوب']]];
const LOG: readonly Option[] = [
    ['ai_risk_score', ['Risk scored', 'تقدير الخطر']], ['reminder_sent', ['Reminder', 'تذكير']], ['assignment', ['Given to', 'أُسندت إلى']], ['promise_recorded', ['Promise', 'وعد بالسداد']], ['promise_broken', ['Promise not kept', 'وعد لم يُوفَ به']], ['settlement_offered', ['Settlement offered', 'عرض تسوية']],
    ['dispute_flagged', ['Disputed', 'اعتراض']], ['dispute_resolved', ['Dispute settled', 'انتهى الاعتراض']], ['escalated_legal', ['Sent to legal', 'أُحيلت للقانونية']], ['escalated_ops', ['Handed to operations', 'حُوِّلت إلى العمليات']], ['written_off', ['Written off', 'أُعدمت']], ['payment_received', ['Paid', 'مدفوعة']], ['plan_created', ['Payment plan made', 'أُنشئت خطة أقساط']],
];
const STRATEGY: readonly Option[] = [['remind', ['Remind', 'ذكّر']], ['call', ['Call', 'اتصل']], ['payment_plan', ['Offer a payment plan', 'اعرض خطة أقساط']], ['settlement', ['Offer a settlement', 'اعرض تسوية']], ['dispute_hold', ['Wait for the dispute', 'انتظر حل الاعتراض']], ['legal', ['Go to legal', 'أحِل للقانونية']], ['write_off', ['Write it off', 'أعدم الدين']]];
const TONES: readonly Option[] = [['', ['Choose for me', 'اختر لي']], ['friendly', ['Friendly', 'ودية']], ['firm', ['Firm', 'حازمة']], ['urgent', ['Urgent', 'عاجلة']], ['formal', ['Formal', 'رسمية']], ['legal_notice', ['Legal notice', 'إنذار قانوني']]];
const CHANNEL: readonly Option[] = [['', ['The one they prefer', 'التي يفضلها']], ['email', ['Email', 'البريد']], ['whatsapp', ['WhatsApp', 'واتساب']], ['sms', ['SMS', 'رسالة نصية']]];
const SENT_BY: readonly Option[] = [...CHANNEL, ['phone', ['Phone', 'الهاتف']], ['gmail', ['Gmail', 'Gmail']], ['outlook', ['Outlook', 'Outlook']], ['sendgrid', ['Email', 'البريد']]];
const INTENT: readonly Option[] = [['promise', ['Promises to pay', 'يعد بالسداد']], ['hardship', ['Cannot pay now', 'لا يستطيع السداد الآن']], ['dispute', ['Disputes the bill', 'يعترض على الفاتورة']], ['refusal', ['Refuses to pay', 'يرفض السداد']], ['paid_claim', ['Says it was paid', 'يقول إنه دفع']], ['other', ['Something else', 'شيء آخر']]];
const MOOD: readonly Option[] = [['positive', ['Positive', 'إيجابي']], ['neutral', ['Neutral', 'محايد']], ['negative', ['Negative', 'سلبي']]];
const OVER = ['paid', 'closed', 'written_off'];

function Risk({ level, score }: { level?: string | null; score?: number | null }) {
    const { say } = useWords();
    return level && RISK[level] ? <Badge tone={RISK[level][1]}>{say(RISK[level][0])} · {score}</Badge> : null;
}

function Case({ id, onBack }: { id: string; onBack: () => void }) {
    const { tr, money, day, moment, label, num } = useWords();
    const isAdmin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { data, error, reload } = useApi<Row>(`/api/collections/cases/${id}`);
    useOnScreen('collections case', id, data?.case?.customer_name);
    const [advice, setAdvice] = useState<Row | null>(null);
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const c = data.case;
    const about = { case_id: id };
    const cash = (n: number) => money(n, c.currency);
    const done = (r?: Row) => { if (r?.ai_failure) notice(aiNote(tr, r)); reload(); };
    const act = (action: string, input: object = {}) => run(action, () => collect(action, { ...about, ...input })).then((r) => { if (r) done(r); return r; });
    const remind = () => dialogs.form(tr('Remind the customer', 'تذكير العميل'), {
        submit: tr('Write and send', 'اكتب وأرسل'), fields: [{ name: 'tone', label: ['Tone', 'النبرة'], type: 'select', options: TONES, half: true }, { name: 'channel', label: ['Through', 'عن طريق'], type: 'select', options: CHANNEL, half: true }, { name: 'force', label: ['Even if one went out today', 'حتى لو أُرسل تذكير اليوم'], type: 'switch' }],
        save: (body) => collect('generate_reminder', { ...about, ...body }), onDone: (r: Row) => { notice(r.sent ? tr('The reminder was sent.', 'تم إرسال التذكير.') : heldBack(tr, r.reason), !!r.sent); reload(); },
    });
    const promise = () => dialogs.form(tr('Promise to pay', 'وعد بالسداد'), {
        initial: { promise_date: isoToday(7), promise_amount: c.outstanding }, fields: [{ name: 'promise_date', label: ['Pays on', 'يدفع يوم'], type: 'date', required: true, half: true }, { name: 'promise_amount', label: ['Amount', 'المبلغ'], type: 'number', required: true, half: true }, { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 2 }],
        save: (body) => collect('record_promise_to_pay', { ...about, ...body }), onDone: reload,
    });
    const dispute = () => dialogs.form(tr('The customer disputes it', 'العميل معترض'), { submit: tr('Stop the reminders', 'إيقاف التذكيرات'), fields: [{ name: 'reason', label: ['What is wrong with the bill?', 'ما الخطأ في الفاتورة؟'], type: 'textarea', rows: 3, required: true }], save: (body) => collect('handle_dispute', { ...about, ...body }), onDone: reload });
    const settle = () => dialogs.form(tr('Propose a settlement', 'اقتراح تسوية'), {
        submit: tr('Work out an offer', 'احسب عرضًا'), initial: { max_discount_pct: 20, expires_days: 7 }, fields: [{ name: 'max_discount_pct', label: ['At most this % off', 'أقصى خصم %'], type: 'number', required: true, half: true }, { name: 'expires_days', label: ['Good for days', 'صالح لأيام'], type: 'number', step: '1', half: true }],
        save: (body) => collect('propose_settlement', { ...about, ...body }), onDone: done,
    });
    const plan = () => dialogs.form(tr('Split into parts', 'تقسيط الفاتورة'), { submit: tr('Make the plan', 'إنشاء الخطة'), initial: { count: 3, first_due_date: isoToday(7) }, fields: PLAN, save: (body) => collect('create_collection_plan', { ...about, ...body }), onDone: reload });
    const assign = () => dialogs.form(tr('Who follows it?', 'من يتابعها؟'), { initial: { user_id: c.assigned_to }, fields: [{ name: 'user_id', label: ['Person', 'الشخص'], type: 'member', required: true }], save: (body) => collect('route_assignment', { ...about, ...body }), onDone: (r: Row) => { if (r.reason) notice(r.reason); reload(); } });
    const legal = (type: 'legal' | 'write_off') => dialogs.confirm(type === 'legal' ? tr('Send to legal', 'إحالة للقانونية') : tr('Write it off', 'إعدام الدين'), type === 'legal' ? tr('Reminders stop, and operations are asked to take legal steps.', 'تتوقف التذكيرات ويُطلب من العمليات اتخاذ إجراء قانوني.') : tr('The case is closed as a debt that will not be paid. The invoice itself stays.', 'تُغلق القضية كدين لن يُسدد، وتبقى الفاتورة كما هي.'), type === 'legal' ? tr('Send', 'إرسال') : tr('Write off', 'إعدام'), () => collect('escalate_legal', { ...about, escalation_type: type }), reload);
    const open = !OVER.includes(c.status);
    const factors = Object.entries(c.risk_factors as Record<string, string>).filter(([, v]) => v);
    return (
        <>
            <Back onClick={onBack} />
            <div className="space-y-5">
                <Panel>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0"><h2 dir="auto" className="font-display text-xl font-bold [overflow-wrap:anywhere]">{c.customer_name}</h2><p className="text-body-sm text-carbon-600">{isAdmin ? <Link className="underline underline-offset-2" href={`/finance?invoice=${c.invoice_id}`}>{tr('Invoice', 'فاتورة')} #{c.invoice_number}</Link> : <>{tr('Invoice', 'فاتورة')} #{c.invoice_number}</>} · {tr('due', 'استحقت')} {day(c.due_on)}</p></div>
                        <div className="flex flex-wrap gap-1"><Badge tone={TONE[c.status]}>{label(STATUS, c.status)}</Badge><Risk level={c.risk_level} score={c.risk_score} /></div>
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-4 text-body-sm sm:grid-cols-4">
                        {([[tr('Left to pay', 'المتبقي'), cash(c.outstanding)], [tr('Late by', 'التأخير'), tr(`${c.days_overdue} days`, `${c.days_overdue} يومًا`)], [tr('Followed by', 'يتابعها'), c.assignee ?? '—'], [tr('May pay within', 'قد يدفع خلال'), c.predicted_days_to_pay === null ? '—' : tr(`${c.predicted_days_to_pay} days`, `${c.predicted_days_to_pay} يومًا`)]] as const).map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-xs text-carbon-500">{name}</dt><dd dir="auto" className="font-semibold tabular-nums [overflow-wrap:anywhere]">{value}</dd></div>)}
                    </dl>
                    {(c.analysis || factors.length > 0) && <div dir="auto" className="mt-4 rounded-lg bg-carbon-50 p-3 text-body-sm">{c.analysis && <p className="font-medium">{c.analysis}</p>}{factors.map(([k, v]) => <p key={k} className="text-carbon-600">{v}</p>)}</div>}
                    {open && (
                        <div className="mt-5 flex flex-wrap gap-2">
                            {c.status !== 'disputed' && <Button size="sm" onClick={remind}>{tr('Send a reminder', 'إرسال تذكير')}</Button>}
                            <Button size="sm" variant="secondary" onClick={promise}>{tr('Record a promise', 'تسجيل وعد')}</Button>
                            <Button size="sm" variant="secondary" loading={busy === 'risk_score'} onClick={() => void act('risk_score', { force_rescore: c.risk_score !== null })}>{c.risk_score === null ? tr('Score the risk', 'تقدير الخطر') : tr('Score again', 'إعادة التقدير')}</Button>
                            <Button size="sm" variant="secondary" loading={busy === 'recommend_strategy'} onClick={() => void run('recommend_strategy', () => collect('recommend_strategy', about)).then((r) => r && setAdvice(r))}>{tr('What should I do?', 'ماذا أفعل؟')}</Button>
                            {!c.has_plan && <Button size="sm" variant="secondary" onClick={plan}>{tr('Split into parts', 'تقسيط الفاتورة')}</Button>}
                            {c.risk_level !== 'low' && <Button size="sm" variant="secondary" onClick={settle}>{tr('Propose a settlement', 'اقتراح تسوية')}</Button>}
                            <Button size="sm" variant="secondary" onClick={assign}>{tr('Assign', 'إسناد')}</Button>
                            {c.status === 'disputed' ? <Button size="sm" variant="secondary" loading={busy === 'handle_dispute'} onClick={() => void act('handle_dispute', { resolved: true })}>{tr('The dispute is settled', 'انتهى الاعتراض')}</Button> : <Button size="sm" variant="secondary" onClick={dispute}>{tr('Disputed', 'معترض عليها')}</Button>}
                            {c.risk_level !== 'low' && c.status !== 'legal' && <Button size="sm" variant="ghost" onClick={() => legal('legal')}>{tr('Send to legal', 'إحالة للقانونية')}</Button>}
                            {c.risk_level !== 'low' && <Button size="sm" variant="ghost" onClick={() => legal('write_off')}>{tr('Write it off', 'إعدام الدين')}</Button>}
                        </div>
                    )}
                    {advice && <div role="status" className="mt-4 rounded-lg bg-carbon-50 p-3 text-body-sm"><p className="font-semibold">{label(STRATEGY, advice.strategy)}</p>{advice.reason && <p dir="auto" className="text-carbon-600">{advice.reason}</p>}{advice.suggested_next && <p dir="auto" className="text-carbon-600">{advice.suggested_next}</p>}{advice.ai_failure && <p className="text-xs text-carbon-500">{aiNote(tr, advice)}</p>}</div>}
                </Panel>
                {(data.promises.length > 0 || data.settlements.length > 0) && (
                    <Panel title={tr('What was agreed', 'ما تم الاتفاق عليه')}>
                        <ul className="divide-y divide-carbon-100 text-body-sm">
                            {data.promises.map((p: Row) => <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span className="min-w-0">{tr('Promise', 'وعد')} {cash(p.amount)} · {day(p.on)}{p.notes && <span dir="auto" className="block text-xs text-carbon-500">{p.notes}</span>}</span><Badge tone={p.status === 'broken' ? 'bad' : p.status === 'kept' ? 'good' : 'neutral'}>{label(PROMISE, p.status)}</Badge></li>)}
                            {data.settlements.map((s: Row) => <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span className="min-w-0">{tr('Settlement', 'تسوية')} {cash(s.offer_amount)} ({num(s.discount_pct, 1)}%){s.expires_at && ` · ${tr('until', 'حتى')} ${day(s.expires_at)}`}{s.rationale && <span dir="auto" className="block text-xs text-carbon-500">{s.rationale}</span>}</span><span className="flex gap-1">{s.requires_approval && <Badge tone="warn">{tr('Needs approval', 'تحتاج موافقة')}</Badge>}<Badge tone={s.status === 'active' ? 'info' : 'neutral'}>{label(OFFER, s.status)}</Badge></span></li>)}
                        </ul>
                    </Panel>
                )}
                {open && <Reader id={id} onDone={reload} currency={c.currency} />}
                <Panel title={tr('What happened', 'آخر ما حدث')}>
                    {!data.logs.length ? <p className="text-body-sm text-carbon-500">{tr('Nothing yet.', 'لا شيء بعد.')}</p> : <ol className="space-y-3 text-body-sm">{data.logs.map((l: Row) => <li key={l.id}><p className="[overflow-wrap:anywhere]"><b>{label(LOG, l.action)}</b>{l.risk_score !== null && l.action === 'ai_risk_score' && ` ${l.risk_score}`}{l.channel && ` · ${label(SENT_BY, l.channel)}`} {l.preview && <span dir="auto" className="text-carbon-600">{l.preview}</span>}</p><p className="text-xs text-carbon-500">{[l.who, moment(l.at)].filter(Boolean).join(' · ')}</p></li>)}</ol>}
                </Panel>
            </div>
        </>
    );
}

/** Paste what the customer wrote, and see what they mean before doing anything. */
function Reader({ id, currency, onDone }: { id: string; currency: string; onDone: () => void }) {
    const { tr, label, day, money } = useWords();
    const { busy, run } = useRun();
    const [text, setText] = useState('');
    const [r, setR] = useState<Row | null>(null);
    return (
        <Panel title={tr('What does the customer mean?', 'ماذا يقصد العميل؟')} sub={tr('Paste their message. Nothing is changed until you press.', 'الصق رسالته. لن يتغير شيء حتى تضغط.')}>
            <div className="space-y-3">
                <TextArea dir="auto" rows={3} aria-label={tr('Message of the customer', 'رسالة العميل')} value={text} onChange={(e) => setText(e.target.value)} className={cn(inputClass, 'py-2')} />
                <Button size="sm" variant="secondary" disabled={!text.trim()} loading={busy === 'read'} onClick={() => void run('read', () => collect('detect_payment_intent', { message_text: text })).then((a) => a && setR(a))}>{tr('Read it', 'اقرأها')}</Button>
                {r && (r.ai_failure ? <p role="status" className="text-body-sm text-carbon-600">{aiNote(tr, r)}</p> : (
                    <div role="status" className="flex flex-wrap items-center gap-2 text-body-sm">
                        <b>{label(INTENT, r.intent)}</b><Badge tone={r.sentiment === 'negative' ? 'bad' : 'neutral'}>{label(MOOD, r.sentiment)}</Badge>{r.promise_amount && <span className="tabular-nums">{money(r.promise_amount, currency)}</span>}{r.promise_date && <span>{day(r.promise_date)}</span>}
                        {r.intent === 'promise' && <Button size="sm" loading={busy === 'keep'} onClick={() => void run('keep', () => collect('record_promise_to_pay', { case_id: id, promise_date: r.promise_date, promise_amount: r.promise_amount })).then((x) => { if (x) { setR(null); setText(''); onDone(); } })}>{tr('Record this promise', 'سجّل هذا الوعد')}</Button>}
                        {r.intent === 'dispute' && <Button size="sm" loading={busy === 'keep'} onClick={() => void run('keep', () => collect('handle_dispute', { case_id: id, reason: text })).then((x) => { if (x) { setR(null); setText(''); onDone(); } })}>{tr('Mark as disputed', 'سجّلها كاعتراض')}</Button>}
                    </div>
                ))}
            </div>
        </Panel>
    );
}

export function Collections() {
    const { tr, money, num, label, day } = useWords();
    const { busy, run } = useRun();
    const [open, setOpen] = useState<string | null>(() => new URLSearchParams(window.location.search).get('case'));
    const [status, setStatus] = useState('');
    const [first, setFirst] = useState(false);
    const [report, setReport] = useState<Row | null>(null);
    const { data, error, reload } = useApi<Row>(`/api/collections/cases${status ? `?status=${status}` : ''}`);
    const { data: won } = useAction<Row>('measure_recovery_attribution', { window_days: 30 }, collect);
    const { data: ranked } = useAction<Row>('prioritize_worklist', first ? { limit: 200 } : null, collect);
    if (open) return <Case id={open} onBack={() => { history.replaceState(null, '', `${window.location.pathname}#collections`); setOpen(null); reload(); }} />;
    if (!data) return <Loading error={error} reload={reload} />;
    const place = new Map<string, Row>((ranked?.worklist ?? []).map((w: Row) => [w.case_id, w]));
    const cases: Row[] = first && ranked ? data.cases.filter((c: Row) => place.has(c.id)).sort((a: Row, b: Row) => place.get(a.id)!.priority - place.get(b.id)!.priority) : data.cases;
    const active = data.cases.filter((c: Row) => !OVER.includes(c.status));
    const sums = active.reduce((all: Record<string, number>, c: Row) => ({ ...all, [c.currency]: (all[c.currency] ?? 0) + c.outstanding }), {});
    const analyse = () => run('portfolio', () => collect('analyze_portfolio')).then((r) => r && setReport(r));
    if (!data.cases.length && !status) return <Empty icon={<HandCoins size={20} />} text={tr('No late invoices. When one is not paid on time, a case opens here by itself.', 'لا توجد فواتير متأخرة. عندما لا تُسدد فاتورة في موعدها تُفتح لها قضية هنا تلقائيًا.')} />;
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <KpiCard accent="neutral" label={tr('Open cases', 'قضايا مفتوحة')} value={num(active.length)} />
                <KpiCard accent="neutral" label={tr('Still to collect', 'بانتظار التحصيل')} value={Object.entries(sums).map(([c, n]) => money(n as number, c)).join(' + ') || '0'} />
                <KpiCard accent="neutral" label={tr('Won back in 30 days', 'تم تحصيله في 30 يومًا')} value={won ? money(won.recovered_total, won.currency) : '…'} hint={won ? tr(`${num(Object.values(won.by_channel as Record<string, number>).reduce((a, b) => a + b, 0))} reminders`, `${num(Object.values(won.by_channel as Record<string, number>).reduce((a, b) => a + b, 0))} تذكيرًا`) : undefined} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Select aria-label={tr('Status', 'الحالة')} value={status} onChange={(e) => setStatus(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}><option value="">{tr('Open cases', 'قضايا مفتوحة')}</option><option value="all">{tr('All cases', 'كل القضايا')}</option>{STATUS.map(([v]) => <option key={v} value={v}>{label(STATUS, v)}</option>)}</Select>
                <Button variant={first ? 'primary' : 'secondary'} aria-pressed={first} onClick={() => setFirst(!first)}>{tr('Best first', 'الأهم أولًا')}</Button>
                <Button variant="secondary" loading={busy === 'portfolio'} onClick={() => void analyse()}>{tr('Analyse all debts', 'تحليل كل الديون')}</Button>
            </div>
            {report && (
                <Panel title={tr('All debts together', 'كل الديون معًا')}>
                    {report.ai_failure ? <p role="status" className="text-body-sm">{aiNote(tr, report)}</p> : <div className="space-y-3 text-body-sm"><p dir="auto">{report.summary}</p><p className="tabular-nums text-carbon-600">{([30, 60, 90] as const).map((d) => `${tr(`${d} days`, `${d} يومًا`)}: ${num(report[`predicted_recovery_${d}d`], 2)}`).join(' · ')}</p>{report.recommendations.length > 0 && <ul dir="auto" className="list-disc space-y-1 ps-5">{report.recommendations.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>}</div>}
                </Panel>
            )}
            {!cases.length ? <p className="text-body-sm text-carbon-500">{tr('No cases like this.', 'لا توجد قضايا بهذه الحالة.')}</p> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">
                    {cases.map((c) => (
                        <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 text-body-sm">
                            <div className="min-w-0 flex-1 basis-44"><button type="button" dir="auto" onClick={() => setOpen(c.id)} className="text-start font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline">{c.customer_name}</button><p className="text-xs text-carbon-500">#{c.invoice_number} · {tr(`${c.days_overdue} days late`, `متأخر ${c.days_overdue} يومًا`)}{c.assignee && <> · <span dir="auto">{c.assignee}</span></>}{c.promise && c.promise.on && <> · {tr('promised', 'وعد')} {day(c.promise.on)}</>}</p></div>
                            <div className="flex flex-wrap gap-1"><Badge tone={TONE[c.status]}>{label(STATUS, c.status)}</Badge>{c.promise?.status === 'broken' && <Badge tone="bad">{tr('Promise not kept', 'وعد لم يُوفَ به')}</Badge>}<Risk level={c.risk_level} score={c.risk_score} /></div>
                            <span className="font-semibold tabular-nums">{money(c.outstanding, c.currency)}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
