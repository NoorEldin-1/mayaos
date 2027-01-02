'use client';

/** How support is doing, what the AI can tell about its tickets, and its rules. */
import { Check, NumberInput, Select, TextArea } from '@components/Controls';
import { AlertTriangle, ArrowRightLeft, Bot, Check as Tick, Clock, Copy, Files, Gauge, LifeBuoy, Lightbulb, LucideIcon, MessageSquareText, Sparkles, Star, StickyNote, Timer } from 'lucide-react';
import { ReactNode, useEffect, useState } from 'react';
import axios from 'axios';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { isDone, SUPPORT_CHANNELS } from '@shared/support';
import { Badge, Bars, inputClass, Loading, Option, post, Row, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';
import { aiNote } from './leads';
import { localize } from './messages';
import { PRIORITY, SOURCES } from './shared';

export const support = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/support/run', { action, input });

/* ── Words ────────────────────────────────────────────────────────────── */

export const TICKET_CHANNELS: readonly Option[] = [['help', ['Help page', 'صفحة المساعدة']], ['manual', ['Opened by the team', 'فتحها الفريق']], ['phone', ['Phone', 'هاتف']], ...SOURCES.filter(([v]) => v !== 'manual')];
/** Where a ticket written by hand may come from. */
export const DESK_CHANNELS: readonly Option[] = [...SUPPORT_CHANNELS, 'phone'].map((c) => TICKET_CHANNELS.find(([v]) => v === c)!);
export const STATUS_TONE: Record<string, Tone> = { open: 'warn', in_progress: 'info', pending: 'info', escalated: 'bad', solved: 'good', ai_solved: 'good', closed: 'neutral' };
export const PRIORITY_TONE: Record<string, Tone> = { low: 'neutral', normal: 'info', high: 'warn', urgent: 'bad' };
export const SENTIMENT: readonly Option[] = [['positive', ['Positive', 'راضٍ']], ['neutral', ['Neutral', 'محايد']], ['negative', ['Negative', 'مستاء']], ['angry', ['Angry', 'غاضب']]];
export const SENTIMENT_TONE: Record<string, Tone> = { positive: 'good', neutral: 'neutral', negative: 'warn', angry: 'bad' };
export const BAND: readonly Option[] = [['low', ['Low', 'منخفضة']], ['medium', ['Medium', 'متوسطة']], ['high', ['High', 'مرتفعة']], ['critical', ['Critical', 'حرجة']]];
export const BAND_TONE: Record<string, Tone> = { low: 'neutral', medium: 'info', high: 'warn', critical: 'bad' };
export const INTENT: readonly Option[] = [
    ['greeting', ['Greeting', 'تحية']], ['question', ['Question', 'سؤال']], ['complaint', ['Complaint', 'شكوى']], ['cancellation', ['Cancellation', 'إلغاء']], ['request', ['Request', 'طلب']], ['other', ['Other', 'أخرى']], ['support_request', ['Support request', 'طلب دعم']],
];
const FACTOR: readonly Option[] = [['sentiment', ['Mood', 'حالة العميل']], ['priority', ['Importance', 'الأهمية']], ['repeat_contact', ['Wrote before', 'تواصل من قبل']], ['sla_risk', ['Deadline', 'الموعد']]];
const WINDOW: readonly Option[] = [['first_response', ['First reply', 'أول رد']], ['resolution', ['Solution', 'الحل']]];

/** Minutes as people say them. */
export function useSpan() {
    const { tr, num } = useWords();
    return (minutes: number) => {
        const n = Math.abs(Math.round(minutes));
        return n < 60 ? tr(`${n} min`, `${n} د`) : n < 2880 ? tr(`${num(n / 60, 1)} h`, `${num(n / 60, 1)} س`) : tr(`${num(n / 1440, 1)} days`, `${num(n / 1440, 1)} يوم`);
    };
}

/** The time left until the next promise, or that it was missed. */
export function SlaChip({ ticket, minutes }: { ticket?: Row; minutes?: number }) {
    const { tr } = useWords();
    const span = useSpan();
    if (ticket && isDone(ticket.status)) return <span className="inline-flex items-center gap-1 text-xs font-medium text-success"><Tick size={13} aria-hidden />{tr('Done', 'انتهت')}</span>;
    const due = ticket ? ((ticket.first_reply_at ? null : ticket.due_at) ?? ticket.resolution_due_at) : null;
    const left = minutes ?? (due ? (new Date(due).getTime() - Date.now()) / 60_000 : null);
    if (left === null) return <span className="text-xs text-carbon-500">—</span>;
    return (
        <span className={cn('inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold tabular-nums', left <= 30 ? 'text-error' : left <= 90 ? 'text-warning' : 'text-carbon-600')}>
            <Clock size={13} aria-hidden />{left <= 0 ? tr(`${span(left)} late`, `متأخرة ${span(left)}`) : tr(`${span(left)} left`, `باقٍ ${span(left)}`)}
        </span>
    );
}

/* ── What the AI answers ──────────────────────────────────────────────── */

export type Tool = 'triage' | 'suggest' | 'handoff' | 'dupes' | 'slarisk' | 'gap' | 'clarify';

export function Factors({ factors }: { factors: Record<string, number> }) {
    const { label } = useWords();
    return <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">{Object.entries(factors).map(([k, v]) => <div key={k} className="flex justify-between gap-2 rounded-lg bg-carbon-50 px-3 py-1.5 text-xs"><dt className="text-carbon-500">{label(FACTOR, k)}</dt><dd className="font-semibold tabular-nums">+{v}</dd></div>)}</dl>;
}

export function AgentNote({ text }: { text: string }) {
    const { tr } = useWords();
    return <div role="note" className="flex items-start gap-2 rounded-lg border border-warning-border bg-warning-bg px-3 py-2 text-xs text-carbon-800"><StickyNote size={14} className="mt-0.5 shrink-0" aria-hidden /><p dir="auto" className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]"><b>{tr('Note for you, not part of the message:', 'ملاحظة لك، وليست جزءًا من الرسالة:')}</b> {text}</p></div>;
}

/** One answer, the same beside a ticket and in the window of all tools. */
export function ToolResult({ tool, data, own, onUse }: { tool: Tool; data: Row; /** The ticket that is open now. */ own?: string; onUse?: (text: string) => void }) {
    const { tr, label, num, lang } = useWords();
    const [copied, setCopied] = useState(false);
    if (data.ai_failure && tool !== 'handoff') return <p role="status" className="text-body-sm text-carbon-600">{aiNote(tr, data)}</p>;
    const quiet = (text: string) => <p className="text-body-sm text-carbon-600">{text}</p>;
    if (tool === 'triage') return <div className="space-y-3"><p className="flex items-baseline gap-2"><span className="font-display text-3xl font-bold tabular-nums">{data.triage_score}</span><span className="text-xs text-carbon-500">/ 100</span><Badge tone={BAND_TONE[data.band]}>{label(BAND, data.band)}</Badge></p><Factors factors={data.factors} /></div>;
    if (tool === 'suggest') {
        return (
            <div className="space-y-3">
                {data.requires_approval && <p className="rounded-lg border border-warning-border bg-warning-bg px-3 py-2 text-xs">{tr('This ticket is escalated. The reply must be approved before it is sent.', 'هذه التذكرة مصعّدة. يلزم اعتماد الرد قبل إرساله.')}</p>}
                <p dir="auto" className="whitespace-pre-line rounded-xl bg-carbon-50 p-4 text-body-sm [overflow-wrap:anywhere]">{data.suggested_reply}</p>
                {data.agent_note && <AgentNote text={data.agent_note} />}
                <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard?.writeText(data.suggested_reply).then(() => setCopied(true))}>{copied ? <Tick size={14} /> : <Copy size={14} />}{copied ? tr('Copied', 'تم النسخ') : tr('Copy the reply', 'نسخ الرد')}</Button>
                <p className="text-xs text-carbon-500">{tr('Read it and correct it before you send it.', 'اقرأه وصححه قبل إرساله.')}</p>
            </div>
        );
    }
    if (tool === 'handoff') {
        return (
            <div className="space-y-3 text-body-sm">
                {data.ai_failure && <p role="status" className="text-carbon-600">{aiNote(tr, data)}</p>}
                <p dir="auto" className="[overflow-wrap:anywhere]">{data.ai_failure ? localize(data.summary, lang) : data.summary}</p>
                {data.sentiment && <p className="flex items-center gap-2 text-xs text-carbon-500">{tr('Mood', 'حالة العميل')}<Badge tone={SENTIMENT_TONE[data.sentiment]}>{label(SENTIMENT, data.sentiment)}</Badge></p>}
                {data.attempted.length > 0 && <div><p className="text-xs font-semibold text-carbon-500">{tr('Already tried', 'ما جرّبناه')}</p><ul dir="auto" className="mt-1 list-disc space-y-1 ps-5">{data.attempted.map((a: string, i: number) => <li key={i}>{a}</li>)}</ul></div>}
                {data.suggested_action && <p dir="auto" className="rounded-lg bg-carbon-50 px-3 py-2"><b>{tr('Next:', 'الخطوة التالية:')}</b> {data.suggested_action}</p>}
            </div>
        );
    }
    if (tool === 'dupes') {
        if (!data.pairs.length) return quiet(tr('No open tickets look alike.', 'لا توجد تذاكر مفتوحة متشابهة.'));
        return <ul className="space-y-2">{data.pairs.map((p: Row) => <li key={p.a.id + p.b.id} className="rounded-xl border border-carbon-200 p-3 text-body-sm"><p className="flex justify-between gap-2 font-semibold tabular-nums"><span>#{p.a.number} ↔ #{p.b.number}</span><span>{tr(`${p.match}% alike`, `تشابه ${p.match}%`)}</span></p><p dir="auto" className="text-carbon-600 [overflow-wrap:anywhere]">{p.a.subject}</p></li>)}</ul>;
    }
    if (tool === 'slarisk') {
        if (!data.at_risk.length) return quiet(tr('No open ticket is close to its deadline.', 'لا توجد تذكرة مفتوحة اقترب موعدها.'));
        return <ul className="space-y-1.5">{data.at_risk.map((r: Row) => <li key={r.ticket_id + r.sla_type} className={cn('flex flex-wrap items-center justify-between gap-2 rounded-lg bg-carbon-50 px-3 py-2 text-body-sm', r.ticket_id === own && 'ring-1 ring-carbon-400')}><span className="tabular-nums">#{r.ticket_number} · {label(WINDOW, r.sla_type)}</span><SlaChip minutes={r.minutes_left} /></li>)}</ul>;
    }
    if (tool === 'clarify') {
        if (data.action !== 'clarify_sent') return quiet(tr('The message is clear enough. The next step is to answer it.', 'الرسالة واضحة بما يكفي. الخطوة التالية هي الرد عليها.'));
        return <div className="space-y-3 text-body-sm"><p dir="auto" className="[overflow-wrap:anywhere]">{data.question}</p>{onUse && <Button size="sm" variant="secondary" onClick={() => onUse(data.question)}>{tr('Use it as the reply', 'استخدامه كرد')}</Button>}</div>;
    }
    return (
        <div className="space-y-2 text-body-sm">
            <p className="text-carbon-600">{tr(`Times asked: ${num(data.cluster_size)}. From 3 on, the AI proposes an article.`, `تكرر السؤال ${num(data.cluster_size)} مرة. من المرة الثالثة يقترح الذكاء الاصطناعي مقالًا.`)}</p>
            {data.proposed_article ? <div className="space-y-2 rounded-xl bg-carbon-50 p-4"><p dir="auto" className="font-semibold">{data.proposed_article.title}</p><p dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere]">{data.proposed_article.draft}</p></div> : <p className="text-carbon-500">{tr('Kept for the review of the articles.', 'حُفظ لمراجعة المقالات.')}</p>}
        </div>
    );
}

const TOOLS: { key: Tool; icon: LucideIcon; name: Option[1]; what: Option[1]; one: boolean }[] = [
    { key: 'triage', icon: Gauge, name: ['Triage score', 'درجة الأولوية'], what: ['How soon a ticket needs somebody, from 0 to 100, and why.', 'مدى استعجال التذكرة من 0 إلى 100، ولماذا.'], one: true },
    { key: 'suggest', icon: MessageSquareText, name: ['Draft a reply', 'كتابة مسودة رد'], what: ['Written from your articles and products.', 'تُكتب من مقالاتك ومنتجاتك.'], one: true },
    { key: 'handoff', icon: ArrowRightLeft, name: ['Handoff summary', 'ملخص التسليم'], what: ['What the next colleague must know.', 'ما يحتاج الزميل التالي إلى معرفته.'], one: true },
    { key: 'dupes', icon: Files, name: ['Find duplicates', 'البحث عن المكرر'], what: ['Open tickets about the same matter.', 'تذاكر مفتوحة عن الموضوع نفسه.'], one: false },
    { key: 'slarisk', icon: Timer, name: ['Deadlines at risk', 'مواعيد مهددة'], what: ['Open tickets that are close to their deadline.', 'تذاكر مفتوحة اقترب موعدها.'], one: false },
    { key: 'gap', icon: Lightbulb, name: ['Missing article', 'مقال ناقص'], what: ['Counts a question without an answer, and proposes an article.', 'يعدّ سؤالًا بلا إجابة ويقترح مقالًا له.'], one: true },
];

/** Tickets of one customer, or about one thing. Counted here, without the AI. */
export function alike(open: Row[]): { a: Row; b: Row; match: number }[] {
    const who = (t: Row) => t.contact_id ?? t.contact_email?.toLowerCase() ?? t.contact_phone;
    return open.flatMap((a, i) => open.slice(i + 1).flatMap((b) => {
        if (who(a) && who(a) === who(b)) return [{ a, b, match: 94 }];
        return a.category && a.intent && a.category === b.category && a.intent === b.intent ? [{ a, b, match: 82 }] : [];
    })).sort((x, y) => y.match - x.match).slice(0, 4);
}

export function Intelligence({ start = 'triage', ticket }: { start?: Tool; ticket?: string }) {
    const { tr, say } = useWords();
    const { busy, run } = useRun();
    const { data, error, reload } = useApi<Row>('/api/records/tickets?all=1');
    const [tool, setTool] = useState<Tool>(start);
    const [picked, setPicked] = useState(ticket ?? '');
    const [results, setResults] = useState<Partial<Record<Tool, Row>>>({});
    if (!data) return <Loading error={error} reload={reload} />;
    // Whatever needs somebody first stands first.
    const tickets: Row[] = [...data.data].sort((a, b) => Number(isDone(a.status)) - Number(isDone(b.status)) || (b.triage_score ?? 0) - (a.triage_score ?? 0));
    const id = picked || tickets[0]?.id;
    const it = TOOLS.find((t) => t.key === tool)!;
    const Icon = it.icon;
    const work = async (): Promise<Row> => {
        if (tool === 'dupes') return { pairs: alike(tickets.filter((t) => !isDone(t.status))) };
        if (tool === 'slarisk') return support('predict_sla_risk');
        if (tool === 'triage') return support('triage_score', { ticket_id: id });
        if (tool === 'suggest') return support('suggest_agent_reply', { ticket_id: id });
        if (tool === 'handoff') return support('summarize_for_handoff', { ticket_id: id });
        const { data: page } = await axios.get<Row>(`/api/support/tickets/${id}`);
        return support('capture_knowledge_gap', { question: lastWords(page) ?? page.ticket.subject });
    };
    const result = results[tool];
    return (
        <div className="space-y-5">
            <div role="group" aria-label={tr('Tools', 'الأدوات')} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {TOOLS.map((t) => <button key={t.key} type="button" aria-pressed={t.key === tool} disabled={busy !== null} onClick={() => setTool(t.key)} className={cn('flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-start text-body-sm', t.key === tool ? 'border-carbon-900 bg-carbon-50 font-semibold' : 'border-carbon-200 text-carbon-600 hover:bg-carbon-50')}><t.icon size={15} className="shrink-0" aria-hidden /><span className="min-w-0">{say(t.name)}</span></button>)}
            </div>
            {it.one && tickets.length > 0 && (
                <Select aria-label={tr('Ticket to look at', 'التذكرة المطلوبة')} value={id} disabled={busy !== null} onChange={(e) => { setPicked(e.target.value); setResults((r) => ({ dupes: r.dupes, slarisk: r.slarisk })); }} className={cn(inputClass, 'h-10')}>
                    {tickets.map((t) => <option key={t.id} value={t.id}>#{t.number} {t.subject}</option>)}
                </Select>
            )}
            {it.one && !tickets.length ? <p className="text-body-sm text-carbon-500">{tr('There is no ticket to look at yet.', 'لا توجد تذكرة بعد.')}</p> : (
                <>
                    <p className="flex items-start gap-2 text-body-sm text-carbon-600"><Icon size={16} className="mt-0.5 shrink-0" aria-hidden />{say(it.what)}</p>
                    {result && <div aria-live="polite" className="rounded-xl border border-carbon-200 p-4"><ToolResult key={`${tool}${id}`} tool={tool} data={result} own={id} /></div>}
                    <Button loading={busy === 'tool'} variant={result ? 'secondary' : 'primary'} onClick={() => void run('tool', work).then((r) => r && setResults((all) => ({ ...all, [tool]: r })))}>{result ? tr('Run again', 'تشغيل مرة أخرى') : tr('Run', 'تشغيل')}</Button>
                </>
            )}
        </div>
    );
}

/** The last thing the customer said, on the ticket or in the conversation behind it. */
export function lastWords({ messages, conversation }: Row): string | null {
    const mine = [...messages].reverse().find((m: Row) => m.author === 'customer');
    const chat = [...conversation].reverse().find((m: Row) => m.direction === 'in' && m.body);
    if (!mine || !chat) return (mine ?? chat)?.body ?? null;
    return new Date(chat.created_at) > new Date(mine.created_at) ? chat.body : mine.body;
}

export function IntelligenceButton({ ticket, start }: { ticket?: string; start?: Tool }) {
    const { tr } = useWords();
    const { open } = useDialogs();
    const title = tr('Support Intelligence', 'ذكاء الدعم');
    return <Button variant="secondary" onClick={() => open(title, <Intelligence ticket={ticket} start={start} />, true)}><Sparkles size={16} />{title}</Button>;
}

/* ── How it is going ──────────────────────────────────────────────────── */

export function Overview({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr, num, label, moment } = useWords();
    const span = useSpan();
    const { data, error, reload } = useApi<Row>('/api/support/dashboard');
    if (!data) return <Loading error={error} reload={reload} />;
    const { stats, funnel, mix } = data;
    const share = (n: number) => (stats.total ? Math.round((n / stats.total) * 100) : 0);
    const bars = (rows: Option[], from: Row) => rows.map(([key, words]) => ({ name: label([[key, words]], key), value: from[key], text: `${num(from[key])} · ${share(from[key])}%` }));
    const lines = (rows: Row[], words: readonly Option[]) => rows.map((r) => ({ name: label(words, r.name), value: r.value, text: num(r.value) }));
    const nothing = tr('Nothing to show yet.', 'لا يوجد ما يُعرض بعد.');
    const did = (t: Row): string => (({
        ai_solved: tr('Solved by the AI', 'حلها الذكاء الاصطناعي'), escalated: tr(`Escalated to ${t.assignee ?? 'a manager'}`, `صُعّدت إلى ${t.assignee ?? 'مدير'}`), in_progress: tr(`${t.assignee ?? 'The team'} replied`, `رد ${t.assignee ?? 'الفريق'}`),
        solved: tr('Solved', 'محلولة'), closed: tr('Closed', 'مغلقة'), pending: tr('Waiting for customer', 'بانتظار العميل'),
    }) as Record<string, string>)[t.status] ?? tr('New ticket', 'تذكرة جديدة');
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-body-sm text-carbon-500">{tr('Last 30 days', 'آخر 30 يومًا')}</p><IntelligenceButton /></div>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
                <KpiCard accent="neutral" icon={LifeBuoy} label={tr('Open', 'مفتوحة')} value={num(stats.open)} hint={tr('They wait for somebody', 'تنتظر الفريق')} />
                <KpiCard accent={stats.escalated ? 'error' : 'neutral'} icon={AlertTriangle} label={tr('Escalated', 'مصعّدة')} value={num(stats.escalated)} hint={tr('Angry or critical', 'غاضبة أو حرجة')} />
                <KpiCard accent="neutral" icon={Bot} label={tr('Solved by the AI', 'حلها الذكاء الاصطناعي')} value={num(stats.auto_resolved)} hint={tr(`${stats.deflection_rate}% of all tickets`, `${stats.deflection_rate}% من كل التذاكر`)} />
                <KpiCard accent="neutral" icon={Clock} label={tr('Average first reply', 'متوسط أول رد')} value={stats.avg_first_response_min === null ? '—' : span(stats.avg_first_response_min)} />
                <KpiCard accent="neutral" icon={Star} label={tr('Satisfaction', 'رضا العملاء')} value={stats.csat_avg === null ? '—' : num(stats.csat_avg, 1)} hint={tr('Out of 5', 'من 5')} />
                <KpiCard accent={stats.sla_at_risk ? 'warning' : 'neutral'} icon={Timer} label={tr('Deadline at risk', 'موعد مهدد')} value={num(stats.sla_at_risk)} hint={tr('30 minutes left, or missed', 'باقٍ 30 دقيقة أو فات موعدها')} />
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('The way of a ticket', 'مسار التذاكر')}><Bars empty={nothing} rows={stats.total ? bars([['incoming', ['Incoming', 'واردة']], ['auto', ['Solved by the AI', 'حلها الذكاء الاصطناعي']], ['human', ['Went to a person', 'ذهبت إلى شخص']], ['escalated', ['Escalated', 'مصعّدة']]], funnel) : []} /></Panel>
                <Panel title={tr('How they ended', 'كيف انتهت')}><Bars empty={nothing} rows={stats.total ? bars([['auto', ['Solved by the AI', 'حلها الذكاء الاصطناعي']], ['agent', ['Solved by the team', 'حلها الفريق']], ['progress', ['In progress', 'قيد العمل']], ['escalated', ['Escalated', 'مصعّدة']]], mix) : []} /></Panel>
                <Panel title={tr('Where customers write', 'أين يكتب العملاء')}><Bars empty={nothing} rows={lines(data.by_channel, TICKET_CHANNELS)} /></Panel>
                <Panel title={tr('What they want', 'ماذا يريدون')}><Bars empty={nothing} rows={lines(data.by_intent, INTENT)} /></Panel>
                <Panel title={tr('Deadlines at risk', 'مواعيد مهددة')}>
                    {!data.at_risk.length ? <p className="text-body-sm text-carbon-500">{tr('Every open ticket is within its time.', 'كل التذاكر المفتوحة في موعدها.')}</p> : <ul className="divide-y divide-carbon-100">{data.at_risk.map((t: Row) => <li key={t.id} className="flex items-center justify-between gap-3 py-2"><button type="button" onClick={() => onOpen(t.id)} dir="auto" className="min-w-0 text-start text-body-sm font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline">#{t.number} {t.subject}</button><SlaChip minutes={t.minutes_left} /></li>)}</ul>}
                </Panel>
                <Panel title={tr('Who has the open ones', 'توزيع المفتوحة على الفريق')}><Bars empty={tr('No open ticket has an owner.', 'لا يوجد مسؤول لأي تذكرة مفتوحة.')} rows={data.workload.map((w: Row) => ({ ...w, text: num(w.value) }))} /></Panel>
            </div>
            <Panel title={tr('Newest tickets', 'أحدث التذاكر')}>
                {!data.recent_tickets.length ? <p className="text-body-sm text-carbon-500">{nothing}</p> : <ul className="divide-y divide-carbon-100">{data.recent_tickets.slice(0, 7).map((t: Row) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5"><div className="min-w-0 text-body-sm"><button type="button" onClick={() => onOpen(t.id)} dir="auto" className="text-start font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline">#{t.number} {t.subject}</button><p dir="auto" className="text-xs text-carbon-500 [overflow-wrap:anywhere]">{did(t)}{t.contact_name && ` · ${t.contact_name}`}</p></div><time className="shrink-0 text-xs text-carbon-500">{moment(t.created_at)}</time></li>)}</ul>}
            </Panel>
        </div>
    );
}

/* ── Rules ────────────────────────────────────────────────────────────── */

const MODES: readonly Option[] = [['auto', ['Automatic', 'تلقائي']], ['semi_auto', ['Half automatic', 'نصف تلقائي']], ['manual', ['By hand', 'يدوي']]];
const TONES: readonly Option[] = [['professional', ['Professional', 'رسمي']], ['friendly', ['Friendly', 'ودود']], ['concise', ['Concise', 'مختصر']], ['empathetic', ['Empathetic', 'متعاطف']]];

function Line({ name, hint, children }: { name: string; hint?: string; children: ReactNode }) {
    return <label className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2"><span className="min-w-0 flex-1 basis-52"><span className="block text-sm font-medium text-carbon-800">{name}</span>{hint && <span className="block text-pretty text-xs text-carbon-500">{hint}</span>}</span>{children}</label>;
}

export function DeskSettings() {
    const { tr, label, say, lang } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { data, error, reload } = useApi<Row>('/api/support/settings');
    const [draft, setDraft] = useState<Row | null>(null);
    useEffect(() => { if (data) setDraft(data.settings); }, [data]);
    if (!data || !draft) return <Loading error={error} reload={reload} />;
    const set = (part: Row) => setDraft((d) => ({ ...d, ...part }));
    const KEYS = ['is_enabled', 'response_mode', 'enabled_channels', 'max_auto_replies_per_conversation', 'auto_close_resolved_hours', 'kb_confidence_threshold', 'confidence_auto', 'confidence_min', 'max_clarify_attempts', 'escalate_on_negative_sentiment', 'escalate_on_critical_priority', 'csat_enabled', 'csat_threshold', 'ai_instructions'];
    const changed = Object.fromEntries(KEYS.filter((k) => JSON.stringify(draft[k]) !== JSON.stringify(data.settings[k])).map((k) => [k, draft[k]]));
    const dirty = Object.keys(changed).length > 0;
    const saved = () => { notice(tr('Saved.', 'تم الحفظ.')); reload(); };
    const save = () => {
        if (changed.is_enabled === false) return dialogs.confirm(tr('Pause support', 'إيقاف الدعم'), localize('Customers get no answers from support while it is off. Confirm that you want this.', lang), tr('Pause support', 'إيقاف الدعم'), () => support('save_settings', { settings: changed, i_understand_support_will_pause: true }), saved);
        return void run('save', () => support('save_settings', { settings: changed })).then((r) => r && saved());
    };
    const number = (key: string, min: number, max: number, step = 1) => <NumberInput required min={min} max={max} step={step} disabled={!admin} value={draft[key]} onChange={(e) => set({ [key]: e.target.value === '' ? '' : Number(e.target.value) })} className={cn(inputClass, 'h-10 w-24 tabular-nums')} />;
    const toggle = (key: string) => <Check type="checkbox" disabled={!admin} checked={draft[key]} onChange={(e) => set({ [key]: e.target.checked })} className="shrink-0" />;
    const notes = draft.ai_instructions ?? {};
    const channels: string[] = draft.enabled_channels ?? SUPPORT_CHANNELS;
    return (
        <div className="space-y-5">
            {!admin && <p className="rounded-lg bg-carbon-50 px-4 py-3 text-body-sm text-carbon-600">{tr('Only an admin can change these settings.', 'لا يغيّر هذه الإعدادات إلا المدير.')}</p>}
            <form className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
                <Panel title={tr('Automation', 'الأتمتة')} sub={tr('How much the AI does before a person steps in.', 'ما يفعله الذكاء الاصطناعي قبل تدخل الفريق.')} bodyClassName="space-y-5 p-5">
                    <Line name={tr('Support is on', 'الدعم يعمل')} hint={tr('Off: nothing is answered and no tickets are opened from messages.', 'عند الإيقاف: لا رد ولا تذاكر جديدة من الرسائل.')}>{toggle('is_enabled')}</Line>
                    <Line name={tr('Who answers', 'من يرد')} hint={tr('Automatic answers what the AI is sure of. Half automatic opens a ticket with a draft. By hand leaves everything to the team.', 'التلقائي يرد على ما هو واثق منه. نصف التلقائي يفتح تذكرة ومعها مسودة. اليدوي يترك كل شيء للفريق.')}>
                        <Select disabled={!admin} value={draft.response_mode} onChange={(e) => set({ response_mode: e.target.value })} className={cn(inputClass, 'h-10 w-auto')}>{MODES.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select>
                    </Line>
                    <Line name={tr('Automatic replies in one conversation', 'الردود التلقائية في المحادثة')} hint={tr('From 1 to 20. After that a person takes over.', 'من 1 إلى 20، وبعدها يتولى الفريق.')}>{number('max_auto_replies_per_conversation', 1, 20)}</Line>
                    <Line name={tr('Close solved tickets after (hours)', 'إغلاق المحلولة بعد (ساعات)')} hint={tr('From 1 to 720. A closed ticket is not opened again by a new message.', 'من 1 إلى 720. التذكرة المغلقة لا تفتحها رسالة جديدة.')}>{number('auto_close_resolved_hours', 1, 720)}</Line>
                </Panel>
                <Panel title={tr('How sure the AI must be', 'درجة ثقة الذكاء الاصطناعي')} sub={tr('From 0 to 1. Below it, a ticket is opened instead of an answer.', 'من 0 إلى 1. تحت هذا الحد تُفتح تذكرة بدل الرد.')} bodyClassName="space-y-5 p-5">
                    <Line name={tr('To answer from the articles', 'للرد من المقالات')}>{number('kb_confidence_threshold', 0, 1, 0.01)}</Line>
                    <Line name={tr('To answer by itself', 'للرد بمفرده')}>{number('confidence_auto', 0, 1, 0.01)}</Line>
                    <Line name={tr('Ask back below', 'السؤال للتوضيح تحت')} hint={tr('The message is not clear: ask one question first.', 'الرسالة غير واضحة: يسأل سؤالًا واحدًا أولًا.')}>{number('confidence_min', 0, 1, 0.01)}</Line>
                    <Line name={tr('Questions back at most', 'أقصى عدد أسئلة توضيح')} hint={tr('From 0 to 5.', 'من 0 إلى 5.')}>{number('max_clarify_attempts', 0, 5)}</Line>
                </Panel>
                <Panel title={tr('Words of the AI', 'أسلوب الذكاء الاصطناعي')} bodyClassName="space-y-5 p-5">
                    <Line name={tr('Tone', 'النبرة')}><Select disabled={!admin} value={notes.reply_tone ?? 'professional'} onChange={(e) => set({ ai_instructions: { system_addendum: '', ...notes, reply_tone: e.target.value } })} className={cn(inputClass, 'h-10 w-auto')}>{TONES.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</Select></Line>
                    <label className="block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Your own instructions', 'تعليماتك الخاصة')}<TextArea dir="auto" rows={4} maxLength={4000} disabled={!admin} value={notes.system_addendum ?? ''} onChange={(e) => set({ ai_instructions: { reply_tone: 'professional', ...notes, system_addendum: e.target.value } })} placeholder={tr('For example: offer a new cup before a refund.', 'مثال: اعرض كوبًا بديلًا قبل رد المبلغ.')} className={cn(inputClass, 'py-2 font-normal leading-relaxed')} /></label>
                </Panel>
                <Panel title={tr('Always a person', 'دائمًا إلى شخص')} sub={tr('However sure the AI is.', 'مهما كانت ثقة الذكاء الاصطناعي.')} bodyClassName="space-y-5 p-5">
                    <Line name={tr('When the customer is angry', 'عندما يكون العميل غاضبًا')}>{toggle('escalate_on_negative_sentiment')}</Line>
                    <Line name={tr('When the matter is critical', 'عندما يكون الأمر حرجًا')}>{toggle('escalate_on_critical_priority')}</Line>
                </Panel>
                <Panel title={tr('Satisfaction', 'رضا العملاء')} sub={tr('One question from 1 to 5 in the chat after a ticket is solved.', 'سؤال واحد من 1 إلى 5 في المحادثة بعد حل التذكرة.')} bodyClassName="space-y-5 p-5">
                    <Line name={tr('Ask the customer', 'سؤال العميل')}>{toggle('csat_enabled')}</Line>
                    <Line name={tr('Follow up below', 'متابعة ما هو أقل من')} hint={tr('A lower score brings the ticket back to a person.', 'التقييم الأقل يعيد التذكرة إلى الفريق.')}>{number('csat_threshold', 1, 5)}</Line>
                </Panel>
                <Panel title={tr('Channels', 'القنوات')} sub={tr('Where support may answer by itself. On the others a person answers.', 'حيث يرد الدعم بنفسه. في غيرها يرد الفريق.')}>
                    <div className="grid grid-cols-2 gap-3">{SUPPORT_CHANNELS.map((c) => <label key={c} className="flex items-center gap-2.5 text-sm"><Check type="checkbox" disabled={!admin} checked={channels.includes(c)} onChange={(e) => set({ enabled_channels: SUPPORT_CHANNELS.filter((x) => (x === c ? e.target.checked : channels.includes(x))) })} />{label(TICKET_CHANNELS, c)}</label>)}</div>
                </Panel>
                {admin && <div className="flex flex-wrap justify-end gap-2 lg:col-span-2"><Button type="button" variant="ghost" disabled={!dirty} onClick={() => setDraft(data.settings)}>{tr('Undo changes', 'تراجع عن التغييرات')}</Button><Button type="submit" disabled={!dirty} loading={busy === 'save'}>{tr('Save changes', 'حفظ التغييرات')}</Button></div>}
            </form>
            <Panel title={tr('Promised times (minutes)', 'المواعيد الموعودة (بالدقائق)')} sub={tr('For new tickets. The team is told before a time runs out.', 'للتذاكر الجديدة. يُنبَّه الفريق قبل انتهاء الوقت.')} bodyClassName="divide-y divide-carbon-100 px-5">
                {[...data.sla].reverse().map((p: Row) => <Promised key={p.priority + p.first_response_minutes + p.resolution_minutes} policy={p} admin={admin} onSaved={saved} />)}
            </Panel>
        </div>
    );
}

function Promised({ policy, admin, onSaved }: { policy: Row; admin: boolean; onSaved: () => void }) {
    const { tr, label } = useWords();
    const { busy, run } = useRun();
    const [first, setFirst] = useState(String(policy.first_response_minutes));
    const [whole, setWhole] = useState(String(policy.resolution_minutes ?? ''));
    const name = label(PRIORITY, policy.priority);
    const box = (text: string, value: string, change: (v: string) => void) => <label className="min-w-0 flex-1 basis-28 space-y-1 text-xs text-carbon-500">{text}<NumberInput required min={1} max={527040} step={1} disabled={!admin} aria-label={`${name}: ${text}`} value={value} onChange={(e) => change(e.target.value)} className={cn(inputClass, 'h-10 tabular-nums')} /></label>;
    return (
        <form className="flex flex-wrap items-end gap-3 py-4" onSubmit={(e) => { e.preventDefault(); void run('save', () => support('save_sla_policy', { policy: { priority: policy.priority, first_response_target: Number(first), resolution_target: Number(whole) } })).then((r) => r && onSaved()); }}>
            <b className="w-full pb-1 text-sm sm:w-24 sm:pb-2.5">{name}</b>
            {box(tr('First reply', 'أول رد'), first, setFirst)}
            {box(tr('Solution', 'الحل'), whole, setWhole)}
            {admin && <Button type="submit" variant="secondary" aria-label={`${tr('Save the times of', 'حفظ مواعيد')} ${name}`} disabled={first === String(policy.first_response_minutes) && whole === String(policy.resolution_minutes ?? '')} loading={busy === 'save'}>{tr('Save', 'حفظ')}</Button>}
        </form>
    );
}

