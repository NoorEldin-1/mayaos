'use client';

/** One ticket: what was said, the answer, and what the AI makes of it. */
import { Select, TextArea } from '@components/Controls';
import { ArrowRightLeft, Check, Gauge, Lightbulb, LucideIcon, MailWarning, MessageCircleQuestion, Paperclip, ShieldCheck, Sparkles, Timer, X } from 'lucide-react';
import axios from 'axios';
import { FormEvent, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { isDone } from '@shared/support';
import { ReadyReplies, Tags, TicketTools } from './care';
import { AgentNote, BAND, BAND_TONE, DESK_CHANNELS, Factors, INTENT, IntelligenceButton, lastWords, PRIORITY_TONE, SENTIMENT, SENTIMENT_TONE, SlaChip, STATUS_TONE, support, TICKET_CHANNELS, Tool, ToolResult } from './desk';
import { Back, Badge, inputClass, Loading, Option, patch, Picker, post, Row, useApi, useDialogs, useIsManager, useRun, useWords } from './kit';
import { localize } from './messages';
import { PRIORITY, TICKET_STATUS } from './shared';

const MAX_FILES = 5;
const TOOLS: { key: Tool; icon: LucideIcon; name: Option[1] }[] = [
    { key: 'triage', icon: Gauge, name: ['Triage', 'الأولوية'] }, { key: 'slarisk', icon: Timer, name: ['Deadlines', 'المواعيد'] }, { key: 'handoff', icon: ArrowRightLeft, name: ['Handoff', 'التسليم'] },
    { key: 'clarify', icon: MessageCircleQuestion, name: ['Ask back', 'سؤال توضيحي'] }, { key: 'gap', icon: Lightbulb, name: ['Missing article', 'مقال ناقص'] },
];
const SCORES: readonly Option[] = [['5', ['5: great', '5: ممتاز']], ['4', ['4: good', '4: جيد']], ['3', ['3: okay', '3: مقبول']], ['2', ['2: poor', '2: ضعيف']], ['1', ['1: bad', '1: سيئ']]];
/** What happened to a ticket besides its messages. */
const EVENTS: readonly Option[] = [
    ['escalate', ['Escalated to a person', 'صُعّدت إلى شخص']], ['handoff', ['Handed over', 'سُلّمت إلى زميل']], ['priority_raised', ['Priority raised', 'رُفعت الأولوية']], ['resolve', ['Solved', 'حُلّت']], ['csat_survey', ['Asked the customer to rate', 'طُلب تقييم العميل']],
    ['csat_followup', ['Rating followed up', 'متابعة التقييم']], ['sla_at_risk', ['Close to its deadline', 'اقترب موعدها']], ['sla_breach', ['Missed its deadline', 'فات موعدها']], ['deduplicated', ['Joined with the same matter', 'ضُمّت إلى الموضوع نفسه']],
];
type Told = ReturnType<typeof useWords>;

/** What became of a message the customer sent elsewhere, in the words of the engine and not of our hopes. */
function followUpText(r: Row, { tr, lang }: Told): [text: string, good: boolean] {
    const missed = (reason: string | null): [string, boolean] => [tr(`Kept, but the customer was not reached: ${reason ?? ''}`, `حُفظت، لكن لم نصل إلى العميل: ${localize(reason ?? '', lang)}`), false];
    if (r.reply) return r.sent ? [tr('Kept. The AI answered the customer.', 'حُفظت، ورد الذكاء الاصطناعي على العميل.'), true] : missed(r.reason_human);
    if (r.ack && !r.ack_sent) return missed(r.ack_reason_human);
    if (r.reason === 'content_filter') return [tr('The content filter held the draft back. The customer was told their message arrived.', 'حجز فلتر المحتوى المسودة، وأُبلغ العميل بوصول رسالته.'), true];
    if (r.action === 'resolved_with_thanks') return [tr('A thank-you: the ticket is solved and the customer was told.', 'رسالة شكر: حُلّت التذكرة وأُبلغ العميل.'), true];
    if (r.action === 'escalated') return [tr('Escalated: the customer was told and the team was alerted.', 'صُعّدت: أُبلغ العميل ونُبّه الفريق.'), true];
    if (r.action === 'queued_for_human' || r.action === 'limit_reached') return [tr('Kept. It waits for a person, and the customer was told.', 'حُفظت، وتنتظر شخصًا من الفريق، وأُبلغ العميل.'), true];
    return [tr('Kept. The customer was told it was added to the ticket.', 'حُفظت، وأُبلغ العميل بإضافتها إلى التذكرة.'), true];
}

export function Ticket({ id, onBack }: { id: string; onBack: () => void }) {
    const words = useWords();
    const { tr, say, label, moment, lang } = words;
    const manager = useIsManager();
    const { data, error, reload } = useApi<Row>(`/api/support/tickets/${id}`);
    useOnScreen('ticket', id, data?.ticket?.subject);
    const { busy, run, notice } = useRun();
    const [body, setBody] = useState('');
    const [note, setNote] = useState<string | null>(null);
    const [files, setFiles] = useState<Row[]>([]);
    const [heard, setHeard] = useState('');
    const [score, setScore] = useState<string | null>(null);
    const [panel, setPanel] = useState<{ tool: Tool; data: Row } | null>(null);
    const picker = useRef<HTMLInputElement>(null);
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const { ticket, messages, conversation, reach, session, triage, desk, log } = data;
    const done = isDone(ticket.status);
    const escalated = ticket.status === 'escalated';
    const change = (part: Row) => void run('change', () => patch(`/api/records/tickets/${id}`, part)).then(reload);
    const clear = () => { setBody(''); setNote(null); setFiles([]); };

    // Without an address nothing can be sent, so the answer is only written down.
    const keep = (internal: boolean) =>
        void run(internal ? 'note' : 'send', () => post(`/api/support/tickets/${id}/reply`, { body, note: internal })).then((r) => {
            if (!r) return;
            clear();
            reload();
            if (!internal) notice(tr('Saved here only. Nothing was sent to the customer.', 'حُفظ هنا فقط، ولم يُرسل شيء إلى العميل.'));
        });
    const send = () =>
        void run('send', () => support('send_reply', { ticket_id: id, message: body, approved: escalated, attachments: files })).then((r) => {
            if (!r) return;
            clear();
            reload();
            if (!r.sent) notice(tr(`The reply was not delivered: ${r.reason_human}`, `لم يصل الرد: ${localize(r.reason_human ?? '', lang)}`), false);
            else notice(escalated ? tr('Approved and sent.', 'اعتُمد وأُرسل.') : tr('Reply sent.', 'أُرسل الرد.'));
        });
    const suggest = () => void run('suggest', () => post(`/api/support/tickets/${id}/suggest`)).then((r) => { if (r) { setBody(r.reply); setNote(r.agent_note ?? ''); } });
    const attach = (list: FileList | null) =>
        void run('attach', async () => {
            for (const file of [...(list ?? [])].slice(0, MAX_FILES - files.length)) {
                const form = new FormData();
                form.append('file', file);
                const { data: made } = await axios.post<Row>('/api/media/upload', form);
                setFiles((all) => [...all, { url: made.url, name: made.name ?? file.name, mime: file.type || null, size: file.size }]);
            }
        }).then(() => { if (picker.current) picker.current.value = ''; });
    const use = (tool: Tool) => {
        const asked = lastWords(data);
        if ((tool === 'clarify' || tool === 'gap') && !asked) return notice(tr('The customer has not written anything yet.', 'لم يكتب العميل شيئًا بعد.'), false);
        const work = { triage: () => support('triage_score', { ticket_id: id }), handoff: () => support('summarize_for_handoff', { ticket_id: id }), slarisk: () => support('predict_sla_risk'), clarify: () => support('auto_clarify', { message_content: asked, classification: { ai_confidence: ticket.ai_confidence } }), gap: () => support('capture_knowledge_gap', { question: asked }) }[tool as 'triage'];
        void run(tool, work).then((r) => {
            if (!r) return;
            setPanel({ tool, data: r });
            if (tool === 'handoff') { notice(tr('The summary is ready, and the one who has the ticket was told.', 'الملخص جاهز، وأُبلغ المسؤول عن التذكرة.')); reload(); }
        });
    };
    const hear = (e: FormEvent) => {
        e.preventDefault();
        if (!heard.trim()) return;
        void run('hear', () => support('process_follow_up', { ticket_id: id, message_content: heard })).then((r) => { if (r) { setHeard(''); reload(); notice(...followUpText(r, words)); } });
    };
    const canAsk = desk.csat_enabled && reach !== null;
    const chosen = score ?? (canAsk ? '' : '5');
    const solve = () =>
        void run('solve', () => support('resolve_session', { ticket_id: id, ...(chosen ? { satisfaction_score: Number(chosen) } : {}) })).then((r) => {
            if (!r) return;
            setScore(null);
            reload();
            if (!chosen) notice(r.survey_sent ? tr('Solved. The customer was asked to rate it.', 'حُلّت، وطُلب من العميل تقييم الخدمة.') : tr(`Solved, but the question did not go out: ${r.survey_reason_human}`, `حُلّت، لكن لم يُرسل السؤال: ${localize(r.survey_reason_human ?? '', lang)}`), r.survey_sent);
            else notice(r.csat_triggered ? tr('Solved. The low rating was passed to the team.', 'حُلّت، وأُبلغ الفريق بالتقييم المنخفض.') : tr('The ticket is solved.', 'حُلّت التذكرة.'));
        });
    const follow = () =>
        void run('follow', () => support('csat_followup', { ticket_id: id, satisfaction_score: Number(score ?? session?.score ?? ticket.rating ?? 5) })).then((r) => {
            if (!r) return;
            reload();
            notice(r.action === 'escalated' ? tr('A low rating: the ticket went back to a person.', 'تقييم منخفض: عادت التذكرة إلى الفريق.') : tr('A happy customer: ask them for a review.', 'عميل راضٍ: اطلب منه تقييمًا عامًا.'));
        });

    const how = !reach ? null : reach.conversation ? tr('Your reply goes to the customer in the same conversation.', 'يصل ردك إلى العميل في المحادثة نفسها.') : ['whatsapp', 'sms'].includes(reach.channel) ? tr(`Your reply goes by ${label(TICKET_CHANNELS, reach.channel)}.`, `يصل ردك عبر ${label(TICKET_CHANNELS, reach.channel)}.`) : tr('Your reply goes by email.', 'يصل ردك بالبريد الإلكتروني.');
    const WHO: Record<string, string> = { customer: ticket.contact_name || tr('Customer', 'العميل'), team: tr('Team', 'الفريق'), ai: tr('AI', 'الذكاء الاصطناعي'), note: tr('Internal note', 'ملاحظة داخلية') };
    const who = (m: Row) => (['customer', 'team'].includes(m.author) && m.sender_name) || WHO[m.author];
    const rated = session?.score ?? ticket.rating;
    const byCustomer = session?.score ? session.score_source === 'customer' : true;
    const spoken = [ticket.summary, ...messages.map((m: Row) => m.body), ...conversation.map((m: Row) => m.body)].filter(Boolean).join(' ');
    const past = [
        { at: ticket.created_at, text: tr(`Opened from: ${label(TICKET_CHANNELS, ticket.channel)}`, `فُتحت من: ${label(TICKET_CHANNELS, ticket.channel)}`) },
        ...messages.map((m: Row) => ({ at: m.created_at, text: m.author === 'customer' ? tr('The customer wrote', 'كتب العميل') : m.author === 'ai' ? tr('The AI replied', 'رد الذكاء الاصطناعي') : m.author === 'note' ? tr('The team wrote a note', 'كتب الفريق ملاحظة') : tr(`${who(m)} replied`, `رد ${who(m)}`) })),
        ...log.filter((l: Row) => EVENTS.some(([v]) => v === l.action)).map((l: Row) => ({ at: l.created_at, text: label(EVENTS, l.action) })),
        ...(ticket.solved_at && !log.some((l: Row) => l.action === 'resolve') ? [{ at: ticket.solved_at, text: label(TICKET_STATUS, ticket.status) }] : []),
    ].sort((a, b) => +new Date(a.at) - +new Date(b.at));
    const scores = <>{SCORES.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}</>;

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-3"><Back onClick={onBack} /><div className="mb-4"><IntelligenceButton ticket={id} start="suggest" /></div></div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                <div className="min-w-0 space-y-5 lg:col-span-2">
                    <Panel title={<span dir="auto">#{ticket.number} {ticket.subject}</span>}>
                        <div className="mb-5 flex flex-wrap items-center gap-2">
                            <Badge tone={STATUS_TONE[ticket.status]}>{label(TICKET_STATUS, ticket.status)}</Badge>
                            <Badge tone={PRIORITY_TONE[ticket.priority]}>{label(PRIORITY, ticket.priority)}</Badge>
                            {ticket.sentiment && <Badge tone={SENTIMENT_TONE[ticket.sentiment]}>{label(SENTIMENT, ticket.sentiment)}</Badge>}
                            {rated && <Badge tone={rated < desk.csat_threshold ? 'warn' : 'good'}>{byCustomer ? tr(`${rated} of 5 from the customer`, `${rated} من 5 من العميل`) : tr(`${rated} of 5 from the team`, `${rated} من 5 من الفريق`)}</Badge>}
                            {ticket.sla_at_risk && <Badge tone="warn">{tr('Deadline at risk', 'موعد مهدد')}</Badge>}
                            <SlaChip ticket={ticket} />
                            {ticket.contact_id && <Link href={`/sales?customer=${ticket.contact_id}`} className="text-xs font-medium underline underline-offset-4">{tr('Open the customer', 'فتح ملف العميل')}</Link>}
                        </div>
                        <div role="group" aria-label={tr('AI tools', 'أدوات الذكاء الاصطناعي')} className="mb-5 flex flex-wrap gap-2">
                            {TOOLS.map((t) => <Button key={t.key} size="sm" variant="secondary" disabled={busy !== null} loading={busy === t.key} onClick={() => use(t.key)}><t.icon size={14} />{say(t.name)}</Button>)}
                        </div>
                        {panel && (
                            <div aria-live="polite" className="mb-5 rounded-xl border border-carbon-200 p-4">
                                <div className="mb-3 flex items-center justify-between gap-2"><b className="text-body-sm">{say(TOOLS.find((t) => t.key === panel.tool)!.name)}</b><Button size="sm" variant="ghost" className="px-2" aria-label={tr('Close the result', 'إغلاق النتيجة')} onClick={() => setPanel(null)}><X size={15} /></Button></div>
                                <ToolResult tool={panel.tool} data={panel.data} own={id} onUse={(text) => { setBody(text); setNote(''); }} />
                            </div>
                        )}
                        {ticket.summary && <div className="mb-5 rounded-xl bg-carbon-50 p-4 text-body-sm"><p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-carbon-500"><Sparkles size={13} aria-hidden />{tr('The problem, as the AI understood it', 'المشكلة كما فهمها الذكاء الاصطناعي')}</p><p dir="auto" className="[overflow-wrap:anywhere]">{ticket.summary}</p></div>}
                        {conversation.length > 0 && (
                            <details open className="mb-5 rounded-xl bg-carbon-50 p-4 text-body-sm">
                                <summary className="cursor-pointer font-medium">{tr('Conversation in the inbox', 'المحادثة في صندوق الوارد')}</summary>
                                <ol className="mt-3 space-y-2">{conversation.map((m: Row) => <li key={m.id}><b className="text-xs text-carbon-500">{m.direction === 'in' ? WHO.customer : WHO.team}</b><p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body ?? `[${m.type}]`}</p></li>)}</ol>
                            </details>
                        )}
                        <ol className="space-y-3">
                            {messages.map((m: Row) => (
                                <li key={m.id} className={cn('rounded-xl border border-carbon-200 p-4 text-body-sm', ['team', 'ai'].includes(m.author) && 'bg-carbon-50', m.author === 'note' && 'border-warning-border bg-warning-bg')}>
                                    <div className="mb-1 flex justify-between gap-2 text-xs text-carbon-500"><b dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{who(m)}</b><time className="shrink-0">{moment(m.created_at)}</time></div>
                                    {m.body && <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p>}
                                    {m.attachments?.length > 0 && <ul className="mt-2 flex flex-wrap gap-2">{m.attachments.map((a: Row, i: number) => <li key={i} className="min-w-0"><a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-2.5 py-1 text-xs underline-offset-4 hover:underline"><Paperclip size={12} className="shrink-0" aria-hidden /><span dir="auto" className="truncate">{a.name}</span></a></li>)}</ul>}
                                    {m.delivery_status === 'failed' && <p className="mt-2 flex items-start gap-1.5 text-xs text-error"><MailWarning size={13} className="mt-0.5 shrink-0" aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{tr('Not delivered.', 'لم تصل.')} {m.delivery_error && localize(m.delivery_error, lang)}</span></p>}
                                </li>
                            ))}
                        </ol>
                        <div className="mt-5 space-y-2">
                            <ReadyReplies ticket={ticket} onPick={(text) => setBody((b) => (b.trim() ? `${b.trim()}\n${text}` : text))} />
                            {note !== null && <p className="text-xs text-carbon-500">{tr('Written by the AI. Read it and correct it before you send it.', 'كتبه الذكاء الاصطناعي. اقرأه وصححه قبل إرساله.')}</p>}
                            {note && <AgentNote text={note} />}
                            {escalated && reach && <p className="flex items-start gap-2 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs"><ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden />{tr('This ticket is escalated: approve the reply before it goes out.', 'هذه التذكرة مصعّدة: اعتمد الرد قبل إرساله.')}</p>}
                            <TextArea dir="auto" rows={5} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} aria-label={tr('Write a reply', 'اكتب ردًا')} placeholder={tr('Write a reply', 'اكتب ردًا')} className={cn(inputClass, 'py-2 leading-relaxed')} />
                            {files.length > 0 && <ul className="flex flex-wrap gap-2">{files.map((f, i) => <li key={f.url} className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-carbon-100 py-1 pe-1 ps-2.5 text-xs"><span dir="auto" className="truncate">{f.name}</span><button type="button" aria-label={`${tr('Remove', 'إزالة')} ${f.name}`} onClick={() => setFiles((all) => all.filter((_, j) => j !== i))} className="rounded-full p-1 hover:bg-carbon-200"><X size={12} /></button></li>)}</ul>}
                            {how ? <p className="text-xs text-carbon-500">{how}</p> : <p className="flex items-start gap-1.5 text-xs text-carbon-600"><MailWarning size={14} className="mt-0.5 shrink-0 text-warning" />{tr('There is no way to reach this customer from here, so the reply is only kept in the ticket.', 'لا توجد وسيلة للوصول إلى هذا العميل من هنا، لذلك يُحفظ الرد داخل التذكرة فقط.')}</p>}
                            <input ref={picker} type="file" multiple hidden aria-label={tr('Files for the reply', 'ملفات الرد')} onChange={(e) => attach(e.target.files)} />
                            <div className="flex flex-wrap justify-end gap-2">
                                <Button variant="ghost" loading={busy === 'suggest'} onClick={suggest}><Sparkles size={16} />{tr('Suggest a reply', 'اقترح ردًا')}</Button>
                                {reach && <Button variant="ghost" loading={busy === 'attach'} disabled={files.length >= MAX_FILES} title={tr(`Up to ${MAX_FILES} files`, `${MAX_FILES} ملفات كحد أقصى`)} onClick={() => picker.current?.click()}><Paperclip size={16} />{tr('Attach', 'إرفاق')}</Button>}
                                <Button variant="secondary" disabled={!body.trim()} loading={busy === 'note'} onClick={() => keep(true)}>{tr('Save as note', 'حفظ كملاحظة')}</Button>
                                {reach ? <Button disabled={(!body.trim() && !files.length) || busy === 'attach'} loading={busy === 'send'} onClick={send}>{escalated ? tr('Approve and send', 'اعتماد وإرسال') : tr('Send', 'إرسال')}</Button> : <Button disabled={!body.trim()} loading={busy === 'send'} onClick={() => keep(false)}>{tr('Keep reply', 'حفظ الرد')}</Button>}
                            </div>
                        </div>
                    </Panel>
                    <Panel title={tr('The customer said something elsewhere', 'قال العميل شيئًا في مكان آخر')} sub={tr('On the phone, for example. A thank-you solves the ticket, anger escalates it, and otherwise the AI answers.', 'في مكالمة مثلًا. الشكر يحل التذكرة، والغضب يصعّدها، وغير ذلك يرد الذكاء الاصطناعي.')}>
                        <form onSubmit={hear} className="flex flex-wrap gap-2">
                            <input dir="auto" maxLength={5000} value={heard} onChange={(e) => setHeard(e.target.value)} aria-label={tr('What the customer said', 'ما قاله العميل')} placeholder={tr('What the customer said', 'ما قاله العميل')} className={cn(inputClass, 'h-10 flex-1 basis-48')} />
                            <Button type="submit" variant="secondary" disabled={!heard.trim()} loading={busy === 'hear'}>{tr('Record it', 'تسجيل')}</Button>
                        </form>
                    </Panel>
                    <Panel title={done ? tr('How it went', 'كيف كانت الخدمة') : tr('Solve the ticket', 'حل التذكرة')} sub={done ? tr('A low rating brings the ticket back to a person. A high one is a chance to ask for a review.', 'التقييم المنخفض يعيد التذكرة إلى الفريق، والمرتفع فرصة لطلب تقييم عام.') : canAsk ? tr('The customer gets one question from 1 to 5, unless you rate it yourself.', 'يصل إلى العميل سؤال واحد من 1 إلى 5، إلا إذا قيّمت بنفسك.') : tr('A low rating tells the team to follow up.', 'التقييم المنخفض ينبه الفريق للمتابعة.')}>
                        {!done && !manager ? <p className="text-body-sm text-carbon-500">{tr('A manager solves the ticket with a rating.', 'المدير هو من يحل التذكرة مع التقييم.')}</p> : (
                            <div className="flex flex-wrap gap-2">
                                <Select aria-label={tr('Rating', 'التقييم')} value={done ? String(score ?? rated ?? 5) : chosen} onChange={(e) => setScore(e.target.value)} className={cn(inputClass, 'h-10 flex-1 basis-48')}>
                                    {!done && canAsk && <option value="">{tr('Ask the customer', 'سؤال العميل')}</option>}
                                    {scores}
                                </Select>
                                {done ? <Button variant="secondary" loading={busy === 'follow'} onClick={follow}>{tr('Follow up on the rating', 'متابعة التقييم')}</Button> : <Button loading={busy === 'solve'} onClick={solve}><Check size={16} />{tr('Solve', 'حل')}</Button>}
                            </div>
                        )}
                    </Panel>
                </div>
                <div className="min-w-0 space-y-5">
                    <Panel title={tr('Details', 'التفاصيل')} bodyClassName="space-y-4 p-5 text-body-sm">
                        <label className="block space-y-1"><span className="text-carbon-500">{tr('Status', 'الحالة')}</span><Select value={ticket.status} onChange={(e) => change({ status: e.target.value })} className={cn(inputClass, 'h-10')}>{TICKET_STATUS.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</Select></label>
                        <label className="block space-y-1"><span className="text-carbon-500">{tr('Priority', 'الأولوية')}</span><Select value={ticket.priority} onChange={(e) => change({ priority: e.target.value })} className={cn(inputClass, 'h-10')}>{PRIORITY.map(([v, t]) => <option key={v} value={v}>{say(t)}</option>)}</Select></label>
                        <label htmlFor="ticket-owner" className="block space-y-1"><span className="text-carbon-500">{tr('Assigned to', 'مسندة إلى')}</span><Picker id="ticket-owner" from="member" value={ticket.assignee_id ?? ''} onChange={(v) => change({ assignee_id: v || null })} /></label>
                        <dl className="space-y-2 border-t border-carbon-100 pt-4">
                            <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Customer', 'العميل')}</dt><dd dir="auto" className="min-w-0 truncate">{ticket.contact_name ?? '—'}</dd></div>
                            <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Email', 'البريد')}</dt><dd dir="ltr" className="min-w-0 truncate">{ticket.contact_email ?? '—'}</dd></div>
                            {ticket.contact_phone && <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Phone', 'الهاتف')}</dt><dd dir="ltr" className="min-w-0 truncate">{ticket.contact_phone}</dd></div>}
                            <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Came from', 'وردت من')}</dt><dd>{label(TICKET_CHANNELS, ticket.channel)}</dd></div>
                            <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('First reply due', 'موعد أول رد')}</dt><dd>{ticket.first_reply_at ? tr('Answered', 'تم الرد') : moment(ticket.due_at)}</dd></div>
                            {ticket.resolution_due_at && <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Solution due', 'موعد الحل')}</dt><dd>{moment(ticket.resolution_due_at)}</dd></div>}
                        </dl>
                        <Tags ticket={ticket} onChange={reload} />
                        <TicketTools ticket={ticket} onChange={reload} />
                    </Panel>
                    <Panel title={tr('What the AI understood', 'ما فهمه الذكاء الاصطناعي')} bodyClassName="space-y-3 p-5 text-body-sm">
                        <dl className="space-y-2">
                            <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('What they want', 'ماذا يريد')}</dt><dd dir="auto">{ticket.intent ? label(INTENT, ticket.intent) : '—'}</dd></div>
                            <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Category', 'التصنيف')}</dt><dd dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{ticket.category ?? '—'}</dd></div>
                            <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('Language', 'اللغة')}</dt><dd>{/\p{Script=Arabic}/u.test(spoken) ? tr('Arabic', 'العربية') : tr('English', 'الإنجليزية')}</dd></div>
                            <div className="flex justify-between gap-3"><dt className="text-carbon-500">{tr('How sure', 'درجة الثقة')}</dt><dd className="tabular-nums">{ticket.ai_confidence === null ? '—' : `${Math.round(ticket.ai_confidence * 100)}%`}</dd></div>
                        </dl>
                        {ticket.ai_confidence !== null && <div className="h-1.5 rounded-full bg-carbon-100" aria-hidden><div className="h-full rounded-full bg-carbon-900" style={{ width: `${ticket.ai_confidence * 100}%` }} /></div>}
                    </Panel>
                    <Panel title={tr('How soon', 'درجة الاستعجال')} action={<Badge tone={BAND_TONE[triage.band]}>{label(BAND, triage.band)}</Badge>} bodyClassName="space-y-3 p-5 text-body-sm">
                        <p className="flex items-baseline gap-2"><span className="text-3xl font-bold tabular-nums">{triage.triage_score}</span><span className="text-xs text-carbon-500">/ 100</span></p>
                        <Factors factors={triage.factors} />
                        {ticket.triage_recommendation && <p className="rounded-lg bg-carbon-50 px-3 py-2"><b>{tr('What to do:', 'المطلوب:')}</b> {localize(ticket.triage_recommendation, lang)}</p>}
                    </Panel>
                    <Panel title={tr('Timeline', 'ما حدث')}><ol className="space-y-3 text-body-sm">{past.map((p, i) => <li key={i} className="border-s-2 border-carbon-200 ps-3"><p dir="auto" className="[overflow-wrap:anywhere]">{p.text}</p><time className="text-xs text-carbon-500">{moment(p.at)}</time></li>)}</ol></Panel>
                </div>
            </div>
        </>
    );
}

/** The AI reads what a customer said and opens the ticket. */
export function useIntake(onOpen: (id: string) => void) {
    const { tr, label } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    return () => dialogs.form(tr('Let the AI read a message', 'دع الذكاء الاصطناعي يقرأ رسالة'), {
        submit: tr('Read it and open a ticket', 'قراءة وفتح تذكرة'),
        fields: [
            { name: 'message_content', label: ['What the customer wrote', 'ما كتبه العميل'], type: 'textarea', required: true, hint: ['The AI finds what they want, how soon, and how they feel.', 'يحدد الذكاء الاصطناعي ما يريده العميل ومدى الاستعجال وحالته.'] },
            { name: 'customer_name', label: ['Their name', 'اسم العميل'], required: true, half: true }, { name: 'customer_email', label: ['Their email', 'بريد العميل'], type: 'email', half: true },
            { name: 'channel', label: ['Where they wrote', 'أين كتب'], type: 'select', options: [...DESK_CHANNELS].sort((a, b) => Number(b[0] === 'web') - Number(a[0] === 'web')) },
        ],
        save: (body) => support('create_ticket_direct', body),
        onDone: (r: Row) => {
            notice(r.ai_failure ? tr('The ticket is open. The AI did not answer, so read it yourself.', 'فُتحت التذكرة. لم يستجب الذكاء الاصطناعي، فاقرأها بنفسك.') : tr(`The AI read it: ${label(INTENT, r.analysis.intent)}, ${label(PRIORITY, r.analysis.priority)} priority.`, `قرأها الذكاء الاصطناعي: ${label(INTENT, r.analysis.intent)}، أولوية ${label(PRIORITY, r.analysis.priority)}.`));
            onOpen(r.ticket.id);
        },
    });
}
