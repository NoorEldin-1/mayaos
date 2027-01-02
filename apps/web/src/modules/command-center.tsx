'use client';

/** The whole workspace on one page: the numbers, what waits for a decision, every section, and the agent to ask. */
import { Select, TextArea } from '@components/Controls';
import { ArrowRight, AudioLines, Check, CheckCircle2, ChevronDown, FileText, Lightbulb, MessageCircleQuestion, RefreshCw, RotateCw, Send, Sparkles, X } from 'lucide-react';
import { FormEvent, ReactNode, useState } from 'react';
import { channelName } from '@components/Inbox/parts';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link, usePage } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { ask, useAgent } from '@stores/useAgent';
import { CenterScene } from '@/scenes/center';
import { Badge, inputClass, Loading, Option, post, Row, Section, useApi, useDialogs, useIsManager, useRun, useWords, Words } from './kit';
import { aiNote } from './leads';
import { ActivityLine } from './operations';
import { Waiting } from './pulse';

const intel = (action: string, input: object) => post<Row>('/api/app/business-intel/run', { action, input });
const MONEY = ['revenue', 'pipeline', 'collections', 'finance'];

const KPIS: Record<string, { label: Words; href: string; hint: (more: string) => Words }> = {
    revenue: { label: ['Revenue collected', 'الإيراد المحصّل'], href: '/finance#invoices', hint: (n) => [`Paid invoices: ${n}`, `فواتير مدفوعة: ${n}`] },
    pipeline: { label: ['Value of open deals', 'قيمة الصفقات المفتوحة'], href: '/sales', hint: () => ['Not won or lost yet', 'لم تُحسم بعد'] },
    deals: { label: ['Active deals', 'صفقات نشطة'], href: '/sales', hint: (n) => [`Won in 30 days: ${n}`, `فزت بها خلال 30 يومًا: ${n}`] },
    tasks: { label: ['Open tasks', 'مهام مفتوحة'], href: '/time#tasks', hint: (n) => [`In progress: ${n}`, `قيد التنفيذ: ${n}`] },
};
const PULSE: Record<string, [label: Words, sub: Words]> = {
    conversations: [['Conversations', 'المحادثات'], ['open', 'مفتوحة']], channels: [['Channels', 'القنوات'], ['connected', 'متصلة']], intake: [['Suggestions of the AI', 'اقتراحات الذكاء الاصطناعي'], ['wait for approval', 'بانتظار الموافقة']],
    support: [['Support', 'الدعم'], ['open tickets', 'تذاكر مفتوحة']], calls: [['Calls', 'المكالمات'], ['today', 'اليوم']], deals: [['Deals', 'الصفقات'], ['open', 'مفتوحة']], collections: [['To collect', 'مستحقات'], ['on sent invoices', 'على فواتير مرسلة']],
    team: [['Team', 'الفريق'], ['employees', 'موظفون']], marketing: [['Marketing', 'التسويق'], ['scheduled posts', 'منشورات مجدولة']], mentions: [['Reviews and mentions', 'التقييمات والإشارات'], ['this week', 'هذا الأسبوع']],
};
/** One line for each section, with its number where it has one. */
const MODULES: Record<string, [name: Words, status: (n: string) => Words]> = {
    'operations-hub': [['Inbox', 'صندوق الوارد'], (n) => [`Open conversations: ${n}`, `محادثات مفتوحة: ${n}`]], sales: [['Sales', 'المبيعات'], (n) => [`Active deals: ${n}`, `صفقات نشطة: ${n}`]], marketing: [['Marketing', 'التسويق'], (n) => [`Scheduled posts: ${n}`, `منشورات مجدولة: ${n}`]],
    finance: [['Finance', 'المالية'], (n) => [`To collect: ${n}`, `مستحقات: ${n}`]], support: [['Support', 'الدعم'], (n) => [`Open tickets: ${n}`, `تذاكر مفتوحة: ${n}`]], hr: [['HR', 'الموارد البشرية'], (n) => [`Employees: ${n}`, `الموظفون: ${n}`]], time: [['Time', 'الوقت'], (n) => [`Open tasks: ${n}`, `مهام مفتوحة: ${n}`]],
    'call-center': [['Calls', 'المكالمات'], (n) => [`Calls today: ${n}`, `مكالمات اليوم: ${n}`]], reputation: [['Reputation', 'السمعة'], (n) => [`Mentions this week: ${n}`, `إشارات هذا الأسبوع: ${n}`]], legal: [['Legal', 'القانوني'], (n) => [`Active contracts: ${n}`, `عقود سارية: ${n}`]],
    automations: [['Automations', 'الأتمتة'], (n) => [`Turned on: ${n}`, `مفعّلة: ${n}`]], warehouse: [['Warehouse', 'المخزن'], () => ['Stock and shipments', 'المخزون والشحنات']], products: [['Products', 'المنتجات'], () => ['The catalogue', 'الكتالوج']],
};
const AGENTS: Record<string, [name: Words, work: (n: string) => Words]> = {
    sales: [['Sales agent', 'وكيل المبيعات'], (n) => [`Follows deals: ${n}`, `يتابع صفقات: ${n}`]], finance: [['Finance agent', 'وكيل المالية'], (n) => [`Drafts and late invoices: ${n}`, `مسودات وفواتير متأخرة: ${n}`]],
    support: [['Support agent', 'وكيل الدعم'], (n) => [`Open tickets: ${n}`, `تذاكر مفتوحة: ${n}`]], operations: [['Operations agent', 'وكيل العمليات'], (n) => [`Suggestions to review: ${n}`, `اقتراحات للمراجعة: ${n}`]],
};
const SOURCES: readonly Option[] = [['finance', ['Finance', 'المالية']], ['sales', ['Sales', 'المبيعات']], ['support', ['Support', 'الدعم']], ['collections', ['Collections', 'التحصيل']], ['hr', ['Staff', 'الموظفون']], ['time', ['Time', 'الوقت']], ['ai', ['Use of AI', 'استهلاك الذكاء الاصطناعي']]];

/** Ten days as a line. The number beside it says the rest. */
function Spark({ values }: { values: number[] }) {
    const top = Math.max(...values);
    if (top <= 0) return null;
    const points = values.map((v, i) => `${(i / (values.length - 1)) * 100},${27 - (v / top) * 25}`).join(' ');
    return <svg aria-hidden viewBox="0 0 100 28" preserveAspectRatio="none" className="mt-3 h-8 w-full rtl:-scale-x-100"><polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" className="text-blaze-500" /></svg>;
}

/** What the numbers say without any AI. */
function useReading(data: Row) {
    const { tr, num, money } = useWords();
    const f = data.facts;
    const cash = (n: number) => money(n, data.currency);
    const parts = [
        f.revenue !== null && tr(`Collected: ${cash(f.revenue)}`, `المحصّل: ${cash(f.revenue)}`), f.owed !== null && tr(`still to collect: ${cash(f.owed)}`, `المتبقي للتحصيل: ${cash(f.owed)}`),
        ...data.kpis.filter((k: Row) => k.key === 'pipeline').map((k: Row) => tr(`open deals: ${cash(k.value)}`, `الصفقات المفتوحة: ${cash(k.value)}`)), tr(`open tickets: ${num(f.tickets)}`, `التذاكر المفتوحة: ${num(f.tickets)}`), tr(`suggestions that wait: ${num(f.waiting)}`, `اقتراحات تنتظر القرار: ${num(f.waiting)}`),
    ].filter(Boolean);
    const quiet = !f.revenue && !f.owed && !f.tickets && !f.waiting && !f.posts && data.kpis.every((k: Row) => !k.value);
    const next = [
        f.late > 0 && tr(`Send reminders for the late invoices (${num(f.late)}).`, `أرسل تذكيرًا بالفواتير المتأخرة (${num(f.late)}).`), f.waiting > 0 && tr(`Decide about the suggestions that wait (${num(f.waiting)}).`, `اتخذ قرارًا في الاقتراحات المنتظرة (${num(f.waiting)}).`),
        f.tickets > 0 && tr(`Answer the open tickets (${num(f.tickets)}).`, `رد على التذاكر المفتوحة (${num(f.tickets)}).`), f.posts > 0 && tr(`Scheduled posts go out by themselves (${num(f.posts)}). Look over them once.`, `المنشورات المجدولة ستُنشر تلقائيًا (${num(f.posts)}). راجعها مرة.`),
    ].filter(Boolean) as string[];
    return {
        summary: quiet ? tr('Your workspace is quiet. Connect a channel or start with a section, and what happens there appears here.', 'مساحة عملك هادئة. اربط قناة أو ابدأ بأي قسم ليظهر هنا ما يحدث فيه.') : `${parts.join(tr(', ', '، '))}.`,
        next: next.length ? next : [tr('Nothing needs you right now.', 'لا شيء يحتاجك الآن.')],
        signals: [
            f.late > 0 && { key: 'late', title: tr(`Late invoices: ${num(f.late)}`, `فواتير متأخرة: ${num(f.late)}`), body: tr(`${cash(f.late_sum)} is past its date. A reminder now helps to collect it.`, `${cash(f.late_sum)} تجاوزت موعدها. التذكير الآن يساعد على تحصيلها.`), how: tr('Sent invoices whose due date has passed, and what is left to pay on them.', 'الفواتير المرسلة التي مر موعدها، ومجموع المتبقي عليها.') },
            f.waiting > 0 && { key: 'waiting', title: tr(`Waiting for a decision: ${num(f.waiting)}`, `بانتظار قرار: ${num(f.waiting)}`), body: tr('The AI prepared these and does nothing before somebody agrees.', 'جهزها الذكاء الاصطناعي ولن ينفذ شيئًا قبل الموافقة.'), how: tr('Suggestions of the operations hub that nobody approved or rejected yet.', 'اقتراحات مركز العمليات التي لم يوافق عليها أو يرفضها أحد بعد.') },
            f.tickets > 0 && { key: 'tickets', title: tr(`Open tickets: ${num(f.tickets)}`, `تذاكر مفتوحة: ${num(f.tickets)}`), body: tr('Watch how long customers wait for a reply.', 'راقب مدة انتظار العملاء للرد.'), how: tr('Tickets that are open, in progress, waiting or escalated.', 'التذاكر المفتوحة أو قيد التنفيذ أو المنتظرة أو المصعّدة.') },
        ].filter(Boolean) as { key: string; title: string; body: string; how: string }[],
    };
}

const Heading = ({ children }: { children: ReactNode }) => <h3 className="mb-2 text-xs font-semibold text-carbon-500">{children}</h3>;
const Lines = ({ items }: { items: string[] }) => <ul className="list-disc space-y-1.5 ps-5 text-body-sm leading-relaxed text-carbon-700">{items.map((x, i) => <li key={i} dir="auto" className="[overflow-wrap:anywhere]">{x}</li>)}</ul>;
/** Why there is less than expected, or nothing. */
function Note({ r }: { r: Row }) {
    const { tr, num } = useWords();
    if (r.ai_error === 'unfounded_numbers') return <p role="alert" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-warning">{tr('The answer held numbers that are not in your data, so it is not shown.', 'احتوى الرد على أرقام ليست في بياناتك، لذلك لم يُعرض.')}</p>;
    if (r.ai_failure) return <p role="alert" className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-warning">{aiNote(tr, r)} {tr('Here is what your numbers say.', 'هذا ما تقوله أرقامك.')}</p>;
    return r.left_out > 0 ? <p className="text-xs text-carbon-500">{tr(`Sentences left out because their numbers are not in your data: ${num(r.left_out)}`, `جمل حُذفت لأن أرقامها ليست في بياناتك: ${num(r.left_out)}`)}</p> : null;
}

type Work = 'insights' | 'report' | 'ask';
const WORK: { key: Work; icon: typeof Sparkles; label: Words; about: Words }[] = [
    { key: 'insights', icon: Sparkles, label: ['Insights', 'قراءة الأرقام'], about: ['The AI reads the numbers of every section and says what they mean.', 'يقرأ الذكاء الاصطناعي أرقام كل الأقسام ويشرح معناها.'] },
    { key: 'report', icon: FileText, label: ['Report', 'تقرير'], about: ['What goes well, what is a risk, and what to do.', 'ما يسير جيدًا، وما يمثل خطرًا، وما ينبغي فعله.'] },
    { key: 'ask', icon: MessageCircleQuestion, label: ['Ask a question', 'اسأل سؤالًا'], about: ['Answered from the numbers of your workspace.', 'الإجابة من أرقام مساحة عملك.'] },
];
const KINDS: readonly Option[] = [['executive_summary', ['Short summary', 'ملخص قصير']], ['detailed', ['Detailed', 'مفصّل']], ['quarterly', ['Of the quarter', 'ربع سنوي']], ['annual', ['Of the year', 'سنوي']]];

/** The three things the AI does with the numbers. */
function Console({ data }: { data: Row }) {
    const { tr, say, label, lang, money } = useWords();
    const { busy, run } = useRun();
    const [work, setWork] = useState<Work>('insights');
    const [got, setGot] = useState<Partial<Record<Work, Row>>>({});
    const [question, setQuestion] = useState('');
    const [kind, setKind] = useState('executive_summary');
    const mine = useReading(data);
    const about = WORK.find((w) => w.key === work)!;
    const r = got[work];
    const go = () => {
        const [action, input] = work === 'insights' ? ['generate_insights', {}] : work === 'report' ? ['generate_report', { report_type: kind }] : ['ask_assistant', { question }];
        void run('work', () => intel(action as string, { ...(input as object), language: lang })).then((x) => x && setGot((all) => ({ ...all, [work]: x })));
    };
    const block = (title: string, items: string[]) => items.length > 0 && <div><Heading>{title}</Heading><Lines items={items} /></div>;
    return (
        <div className="space-y-5">
            <div role="group" aria-label={tr('What to do', 'المطلوب')} className="flex flex-wrap gap-2">
                {WORK.map(({ key, icon: Icon, label: name }) => <Button key={key} size="sm" variant={key === work ? 'primary' : 'secondary'} aria-pressed={key === work} disabled={busy !== null} onClick={() => setWork(key)}><Icon size={14} />{say(name)}{got[key] && <Check size={13} aria-hidden />}</Button>)}
            </div>
            <p className="text-pretty text-body-sm text-carbon-600">{say(about.about)}</p>
            <form onSubmit={(e) => { e.preventDefault(); go(); }} className="space-y-3">
                {work === 'ask' && <TextArea dir="auto" rows={3} maxLength={2000} value={question} onChange={(e) => setQuestion(e.target.value)} aria-label={tr('Your question', 'سؤالك')} placeholder={tr('For example: what needs my attention today?', 'مثال: ما الذي يحتاج انتباهي اليوم؟')} className={cn(inputClass, 'py-2.5 leading-relaxed')} />}
                {work === 'report' && <Select aria-label={tr('Kind of report', 'نوع التقرير')} value={kind} onChange={(e) => setKind(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}>{KINDS.map(([v, name]) => <option key={v} value={v}>{say(name)}</option>)}</Select>}
                <Button type="submit" loading={busy === 'work'} disabled={work === 'ask' && question.trim().length < 6}>{work === 'ask' ? tr('Ask', 'اسأل') : r ? tr('Write it again', 'أعد كتابته') : tr('Write it', 'اكتبه')}</Button>
            </form>
            {r && (
                <div aria-live="polite" className="space-y-4 border-t border-carbon-100 pt-5">
                    <Note r={r} />
                    {work === 'ask' ? (
                        <>
                            <p dir="auto" className="whitespace-pre-wrap text-body-sm leading-relaxed text-carbon-800 [overflow-wrap:anywhere]">{r.answer || mine.summary}</p>
                            {r.data_sources.length > 0 && <p className="flex flex-wrap items-center gap-1.5 text-xs text-carbon-500">{tr('Read from', 'المصدر')}: {r.data_sources.map((s: string) => <Badge key={s}>{label(SOURCES, s)}</Badge>)}</p>}
                        </>
                    ) : (
                        <>
                            <p dir="auto" className="rounded-xl bg-carbon-50 p-4 text-body-sm leading-relaxed text-carbon-800 [overflow-wrap:anywhere]">{r.summary || r.executive_summary || mine.summary}</p>
                            {block(tr('What stands out', 'أبرز الملاحظات'), work === 'insights' ? (r.insights.length ? r.insights : mine.signals.map((s) => `${s.title}. ${s.body}`)) : r.highlights)}
                            {work === 'report' && block(tr('Risks', 'المخاطر'), r.risks)}
                            {block(tr('What to do', 'المقترح'), r.recommendations.length ? r.recommendations : mine.next)}
                            {work === 'report' && r.top_customers.length > 0 && block(tr('Best customers', 'أفضل العملاء'), r.top_customers.map((c: Row) => `${c.name}: ${money(c.spend, data.currency)}`))}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

/** What the AI prepared and a person decides. */
function Decisions({ data, reload }: { data: Row; reload: () => void }) {
    const { tr, num, lang } = useWords();
    const manager = useIsManager();
    const { busy, run } = useRun();
    const decide = (id: string, decision: 'approve' | 'reject') =>
        void run(`${decision}:${id}`, () => post('/api/app/operations-hub/run', { action: 'decide', input: { intake_id: id, decision, decision_token: `${id}:${decision}` } }), decision === 'approve' ? tr('Approved.', 'تمت الموافقة.') : tr('Rejected. Nothing was done.', 'تم الرفض ولم يُنفذ شيء.')).then(reload);
    return (
        <Panel title={tr('Waits for your decision', 'بانتظار قرارك')} sub={tr('Prepared by the AI. Nothing happens before a yes.', 'جهزها الذكاء الاصطناعي. لا يحدث شيء قبل الموافقة.')} action={data.waiting > 0 && <Badge>{num(data.waiting)}</Badge>} bodyClassName="px-5 pb-3 pt-1">
            {!data.intakes.length ? <p className="flex items-center gap-2 py-4 text-body-sm text-carbon-600"><CheckCircle2 size={18} className="shrink-0 text-success" />{tr('Nothing waits for approval.', 'لا يوجد ما ينتظر الموافقة.')}</p> : (
                <ul className="divide-y divide-carbon-100">
                    {data.intakes.map((i: Row) => {
                        const title = i.title ?? tr('A message that needs a look', 'رسالة تحتاج مراجعة');
                        return (
                            <li key={i.id} className="flex items-center gap-3 py-3">
                                <div className="min-w-0 flex-1">
                                    <p dir="auto" className="line-clamp-2 text-body-sm font-medium [overflow-wrap:anywhere]">{title}</p>
                                    <p className="text-xs text-carbon-500">{[i.channel && channelName(i.channel, lang), tr(`sure ${num(i.confidence * 100)}%`, `الثقة ${num(i.confidence * 100)}%`), tr(`sensitive ${num(i.criticality * 100)}%`, `الحساسية ${num(i.criticality * 100)}%`)].filter(Boolean).join(' · ')}</p>
                                </div>
                                {manager && (['approve', 'reject'] as const).map((d) => <Button key={d} size="sm" variant="secondary" className="px-2" loading={busy === `${d}:${i.id}`} disabled={busy !== null} aria-label={`${d === 'approve' ? tr('Approve', 'موافقة') : tr('Reject', 'رفض')}: ${title}`} onClick={() => decide(i.id, d)}>{busy === `${d}:${i.id}` ? null : d === 'approve' ? <Check size={15} /> : <X size={15} />}</Button>)}
                            </li>
                        );
                    })}
                </ul>
            )}
            {data.waiting > data.intakes.length && <Link href="/operations-hub#approvals" className="block border-t border-carbon-100 py-3 text-body-sm font-medium underline underline-offset-4">{tr('See all', 'عرض الكل')}</Link>}
        </Panel>
    );
}

/** The day in words: from the numbers at once, from the AI on a press. */
function Briefing({ data }: { data: Row }) {
    const { tr, lang } = useWords();
    const { busy, run } = useRun();
    const mine = useReading(data);
    const [r, setR] = useState<Row | null>(null);
    return (
        <Panel className="xl:col-span-2" title={tr('Briefing of today', 'موجز اليوم')} sub={r && !r.ai_failure ? tr('Written by the AI from your numbers', 'كتبه الذكاء الاصطناعي من أرقامك') : tr('Counted from your workspace', 'محسوب من بيانات مساحة عملك')}
            action={data.intel && <Button size="sm" variant="secondary" loading={busy === 'brief'} onClick={() => void run('brief', () => intel('generate_insights', { language: lang })).then((x) => x && setR(x))}><RotateCw size={14} />{tr('Let the AI write it', 'اكتبه بالذكاء الاصطناعي')}</Button>}>
            <div aria-live="polite" className="space-y-4">
                {r && <Note r={r} />}
                <p dir="auto" className="text-pretty text-body leading-relaxed text-carbon-800 [overflow-wrap:anywhere]">{r?.summary || mine.summary}</p>
                <div><Heading>{tr('What to do', 'المقترح')}</Heading><Lines items={r?.recommendations.length ? r.recommendations : mine.next} /></div>
            </div>
        </Panel>
    );
}

/** The agent answers in its panel, which stays open on every page. */
function AskAgent() {
    const { tr, lang } = useWords();
    const [text, setText] = useState('');
    const send = (e: FormEvent) => { e.preventDefault(); if (!text.trim()) return; useAgent.setState({ open: true }); void ask(text.trim(), lang); setText(''); };
    return (
        <form onSubmit={send} className="flex flex-wrap items-center gap-2 rounded-2xl border border-carbon-200 bg-card p-3">
            <input dir="auto" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} aria-label={tr('Ask the agent', 'اسأل الوكيل')} placeholder={tr('Ask about anything, or ask for something to be done', 'اسأل عن أي شيء أو اطلب تنفيذ عمل')} className={cn(inputClass, 'h-10 min-w-0 flex-1 basis-48')} />
            <Button type="submit" className="px-3" disabled={!text.trim()} aria-label={tr('Send', 'إرسال')}><Send size={16} className="rtl:-scale-x-100" /></Button>
            <Button type="button" variant="secondary" onClick={() => useAgent.setState({ open: true, voice: true })}><AudioLines size={16} />{tr('Talk', 'تحدث')}</Button>
        </form>
    );
}

function Overview({ data, reload }: { data: Row; reload: () => void }) {
    const { tr, say, num, money } = useWords();
    const { agent } = usePage().props;
    const [open, setOpen] = useState<string | null>(null);
    const { signals } = useReading(data);
    const show = (key: string, n: number) => (MONEY.includes(key) ? money(n, data.currency) : num(n));
    return (
        <div className="space-y-5">
            {agent && <AskAgent />}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {data.kpis.map((k: Row) => (
                    <KpiCard key={k.key} accent="neutral" href={KPIS[k.key].href} label={say(KPIS[k.key].label)} value={<span className="text-2xl">{show(k.key, k.value)}</span>}
                        hint={<><span className="flex flex-wrap items-center justify-between gap-x-2"><span>{say(KPIS[k.key].hint(num(k.more ?? 0)))}</span>{k.change !== null && <span dir="ltr" className="tabular-nums" title={tr('The last five days beside the five before them', 'آخر خمسة أيام مقارنة بالخمسة التي قبلها')}>{k.change > 0 ? '+' : ''}{num(k.change)}%</span>}</span><Spark values={k.spark} /></>} />
                ))}
            </div>
            <CenterScene data={data} names={PULSE} show={show} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Decisions data={data} reload={reload} />
                <Panel title={tr('Needs attention', 'يحتاج انتباهك')} sub={tr('From every section', 'من كل الأقسام')} bodyClassName="p-2">
                    {!data.attention.length ? <p className="flex items-center gap-2 p-3 text-body-sm text-carbon-600"><CheckCircle2 size={18} className="shrink-0 text-success" />{tr('Nothing is waiting for you.', 'لا يوجد ما ينتظرك.')}</p> : <ul>{data.attention.map((a: Row) => <Waiting key={a.key} item={a} />)}</ul>}
                </Panel>
            </div>
            <Panel title={tr('Pulse', 'نبض العمل')} sub={tr('Live counts of the sections', 'أعداد الأقسام الآن')} bodyClassName="p-3">
                <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3 xl:grid-cols-5">
                    {data.pulse.map((p: Row) => <li key={p.key}><Link href={p.href} className="block h-full rounded-xl px-3 py-2.5 hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"><span className="block text-xs text-carbon-500">{say(PULSE[p.key][0])}</span><b className="mt-0.5 block text-lg tabular-nums">{show(p.key, p.value)}</b><span className="block text-xs text-carbon-500">{say(PULSE[p.key][1])}</span></Link></li>)}
                </ul>
            </Panel>
            <Panel title={tr('Sections', 'الأقسام')} bodyClassName="p-3">
                {!data.modules.length ? <p className="p-3 text-body-sm text-carbon-500">{tr('No section is switched on for this workspace.', 'لا يوجد قسم مفعّل في مساحة العمل هذه.')}</p> : (
                    <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-3">
                        {data.modules.map((m: Row) => <li key={m.key}><Link href={m.href} className="group flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"><span className="min-w-0 flex-1"><b className="block text-body-sm font-medium">{say(MODULES[m.key][0])}</b><span className="block truncate text-xs text-carbon-500">{say(MODULES[m.key][1](show(m.key, m.value ?? 0)))}</span></span><ArrowRight size={16} aria-hidden className="shrink-0 text-carbon-400 group-hover:text-carbon-700 rtl:-scale-x-100" /></Link></li>)}
                    </ul>
                )}
            </Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('AI agents', 'وكلاء الذكاء الاصطناعي')} sub={tr('What each of them has in hand', 'ما بين يدي كل واحد منهم')} bodyClassName="px-5 py-2">
                    {!data.agents.length ? <p className="py-3 text-body-sm text-carbon-500">{tr('No section with an agent is switched on.', 'لا يوجد قسم مفعّل له وكيل.')}</p> : (
                        <ul className="divide-y divide-carbon-100">
                            {data.agents.map((a: Row) => <li key={a.key} className="flex items-center justify-between gap-3 py-3 text-body-sm"><span className="min-w-0"><b className="block font-medium">{say(AGENTS[a.key][0])}</b><span className="text-xs text-carbon-500">{a.value ? say(AGENTS[a.key][1](num(a.value))) : tr('Nothing to do', 'لا عمل الآن')}</span></span><Badge tone={a.value ? 'good' : 'neutral'}>{a.value ? tr('Has work', 'لديه عمل') : tr('Idle', 'في انتظار العمل')}</Badge></li>)}
                        </ul>
                    )}
                </Panel>
                <Panel title={tr('Signals', 'إشارات مهمة')} sub={tr('Found in your numbers', 'مستخرجة من أرقامك')} bodyClassName="px-5 py-2">
                    {!signals.length ? <p className="py-3 text-body-sm text-carbon-500">{tr('Nothing stands out right now.', 'لا يوجد ما يلفت النظر الآن.')}</p> : (
                        <ul className="divide-y divide-carbon-100">
                            {signals.map((s) => (
                                <li key={s.key} className="flex gap-3 py-3 text-body-sm">
                                    <Lightbulb size={16} aria-hidden className="mt-0.5 shrink-0 text-carbon-400" />
                                    <div className="min-w-0"><b className="font-medium">{s.title}</b><p className="mt-0.5 text-pretty text-carbon-600">{s.body}</p>
                                        <button type="button" aria-expanded={open === s.key} aria-label={`${tr('How it was counted', 'كيف حُسبت')}: ${s.title}`} onClick={() => setOpen(open === s.key ? null : s.key)} className="mt-1.5 inline-flex items-center gap-1 rounded text-xs font-medium text-carbon-600 hover:text-carbon-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">{tr('How it was counted', 'كيف حُسبت')}<ChevronDown size={13} className={cn('transition-transform', open === s.key && 'rotate-180')} /></button>
                                        {open === s.key && <p className="mt-1.5 rounded-lg bg-carbon-50 px-3 py-2 text-xs text-carbon-600">{s.how}</p>}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            </div>
            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-3">
                <Briefing data={data} />
                <Panel title={tr('What happened', 'آخر ما حدث')}>
                    {!data.activity.length ? <p className="text-body-sm text-carbon-500">{tr('Work in the business sections is recorded here.', 'يُسجَّل هنا العمل في أقسام النشاط.')}</p> : <ol className="max-h-96 space-y-3 overflow-y-auto text-body-sm">{data.activity.map((a: Row) => <ActivityLine key={a.id} a={a} />)}</ol>}
                </Panel>
            </div>
        </div>
    );
}

export default function CommandCenter() {
    const { tr, clock } = useWords();
    const { data, error, reload } = useApi<Row>('/api/command-center');
    const dialogs = useDialogs();
    return (
        <Section module="command-center" actions={data && (
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-carbon-500">{data.worker_online ? tr('Updated', 'آخر تحديث') : tr('The background service is stopped. Updated', 'خدمة الخلفية متوقفة. آخر تحديث')} {clock(data.updated_at)}</span>
                <Button size="sm" variant="secondary" className="px-2" aria-label={tr('Refresh', 'تحديث')} onClick={reload}><RefreshCw size={15} /></Button>
                {data.intel && <Button size="sm" onClick={() => dialogs.open(tr('Business intelligence', 'ذكاء الأعمال'), <Console data={data} />, true)}><Sparkles size={14} />{tr('Ask the AI about the numbers', 'اسأل الذكاء الاصطناعي عن الأرقام')}</Button>}
            </div>
        )}>
            {() => (data ? <Overview data={data} reload={reload} /> : <Loading error={error} reload={reload} />)}
        </Section>
    );
}
