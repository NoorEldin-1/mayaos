'use client';

/** What the AI wants to do and may not do alone: the approvals, what was decided, the numbers and the settings. */
import { Check, NumberInput, Range, TextArea } from '@components/Controls';
import { Check as Tick, CheckCircle2, Clock, Gauge, ListChecks, Plug, RotateCcw, ShieldCheck, Undo2, X } from 'lucide-react';
import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { channelName } from '@components/Inbox/parts';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Details, type Item, Stage, Strip, usePicked } from '@components/Scene';
import { type Group, GroupTree } from '@/scenes/groups';
import { heldBack } from './finance-invoice';
import { Badge, Bars, Columns, inputClass, Loading, Option, post, Row, Tone, useApi, useDialogs, useIsAdmin, useIsManager, useRun, useWords } from './kit';
import { aiNote } from './leads';
import { localize } from './messages';
import { PRIORITY } from './shared';

const hub = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/operations-hub/run', { action, input });
const REFRESH_MS = 30_000;

/** Read again while somebody looks at it: a customer does not wait for a reload. */
export function useHub() {
    const state = useApi<Row>('/api/operations/hub');
    const { reload } = state;
    useEffect(() => {
        const timer = setInterval(() => { if (!document.hidden) reload(); }, REFRESH_MS);
        return () => clearInterval(timer);
    }, [reload]);
    return state;
}
type Hub = ReturnType<typeof useHub>;

const STEPS: readonly Option[] = [
    ['reply_message', ['Reply to the customer', 'رد على العميل']], ['send_reply', ['Reply to the customer', 'رد على العميل']], ['create_task', ['Create a task', 'إنشاء مهمة']], ['assign_task', ['Create a task', 'إنشاء مهمة']],
    ['create_lead', ['Add a lead', 'إضافة عميل محتمل']], ['route_to_sales', ['Add a lead', 'إضافة عميل محتمل']], ['route_to_support', ['Open a support ticket', 'فتح تذكرة دعم']], ['create_ticket', ['Open a support ticket', 'فتح تذكرة دعم']],
    ['notify', ['Notify the team', 'تنبيه الفريق']], ['notify_team', ['Notify the team', 'تنبيه الفريق']], ['send_product_image', ['Send a product picture', 'إرسال صورة منتج']],
    ['order_upsert', ['Prepare an order', 'تجهيز طلب']], ['order_confirm', ['Confirm the order', 'تأكيد الطلب']], ['order_cancel', ['Cancel the order', 'إلغاء الطلب']], ['record_decision', ['Note a decision', 'تسجيل قرار']], ['rim_action', ['Protect the reputation', 'حماية السمعة']], ['csat_recorded', ['Record the rating of the customer', 'تسجيل تقييم العميل']],
];
const REASONS: readonly Option[] = [
    ['criticality', ['Sensitive matter', 'موضوع حساس']], ['low_confidence', ['The AI is not sure', 'الذكاء الاصطناعي غير متأكد']], ['manual_override', ['Set to wait for a person', 'مضبوط لينتظر موظفًا']], ['ai_agent_off', ['Draft, nothing was sent', 'مسودة ولم يُرسل شيء']], ['handover', ['Needs a person', 'يحتاج موظفًا']],
];
const TAGS: readonly Option[] = [['sales', ['Sales', 'المبيعات']], ['finance', ['Finance', 'المالية']], ['hr', ['People', 'الموظفون']], ['marketing', ['Marketing', 'التسويق']], ['ticketing', ['Support', 'الدعم']], ['general', ['General', 'عام']], ['new_lead', ['New lead', 'عميل محتمل جديد']], ['existing_customer', ['Customer', 'عميل حالي']], ['employee', ['Employee', 'موظف']], ['owner', ['Owner', 'صاحب النشاط']]];
const DECISIONS: readonly Option[] = [['approve', ['Approved', 'وافق']], ['reject', ['Rejected', 'رفض']], ['revert', ['Taken back', 'تراجع']]];
const BLOCKS: readonly Option[] = [
    ['SUBSCRIPTION_INACTIVE', ['No active subscription', 'لا يوجد اشتراك فعّال']], ['HUB_DISABLED', ['The hub was off', 'المركز متوقف']], ['CHANNEL_DISABLED', ['The channel was off', 'القناة متوقفة']], ['DUPLICATE_MESSAGE', ['Already read', 'قُرئت من قبل']],
    ['RATE_LIMITED', ['Too many replies', 'ردود كثيرة']], ['ANTI_LOOP', ['Going in circles', 'محادثة تدور في حلقة']], ['PLAN_LIMIT', ['AI allowance used up', 'انتهى رصيد الذكاء الاصطناعي']], ['AI_FAILURE', ['The AI did not answer', 'لم يرد الذكاء الاصطناعي']],
    ['CONTENT_BLOCKED', ['Reply held back by the filter', 'رد أوقفه الفلتر']], ['DEBOUNCED_SUPERSEDED', ['The customer wrote again', 'كتب العميل رسالة أحدث']], ['INTAKE_EXPIRED', ['Nobody decided in time', 'لم يُتخذ قرار في الوقت']], ['other', ['Other', 'أخرى']],
];
const FILTERED: readonly Option[] = [
    ['credit_card', ['The reply held a card number, so it was not sent.', 'احتوى الرد على رقم بطاقة، لذلك لم يُرسل.']], ['ssn', ['The reply held a national number, so it was not sent.', 'احتوى الرد على رقم قومي، لذلك لم يُرسل.']], ['credential', ['The reply held a secret key, so it was not sent.', 'احتوى الرد على مفتاح سري، لذلك لم يُرسل.']],
    ['blocked_pattern', ['The reply held one of your blocked words, so it was not sent.', 'احتوى الرد على كلمة محظورة عندك، لذلك لم يُرسل.']], ['too_long', ['The reply was longer than you allow, so it was not sent.', 'الرد أطول من الحد المسموح، لذلك لم يُرسل.']],
];

/** The same steps as everywhere: how sensitive it is becomes how soon it should be looked at. */
const priorityOf = (n: number): [string, Tone] => (n >= 0.75 ? ['urgent', 'bad'] : n >= 0.5 ? ['high', 'warn'] : n >= 0.25 ? ['normal', 'info'] : ['low', 'neutral']);

function useNames() {
    const { tr, label, lang } = useWords();
    return {
        channel: (c: string | null) => (!c || c === 'other' ? tr('No channel', 'بلا قناة') : c === 'billing' ? tr('Finance', 'المالية') : c === 'meeting' ? tr('Meeting', 'اجتماع') : c === 'reputation' ? tr('Reputation', 'السمعة') : c === 'voice_call' ? tr('Phone call', 'مكالمة هاتفية') : channelName(c, lang)),
        why: (detail?: string) => {
            const [, filter] = /content_filter:(\w+)/.exec(detail ?? '') ?? [];
            if (filter) return label(FILTERED, filter);
            // The offers and campaigns of the reputation section say in a sentence why they were not carried out.
            if (/(not sent|already|any more|to carry out)\.$/.test(detail ?? '')) return localize(detail!, lang);
            if (/^engine not enabled|^could not create/.test(detail ?? '')) return tr('This section is off, or it cannot do this.', 'هذا القسم متوقف أو لا يستطيع تنفيذ ذلك.');
            return heldBack(tr, /^reply blocked: (\w+)$/.exec(detail ?? '')?.[1]);
        },
    };
}

/* ── Approvals ────────────────────────────────────────────────────────── */

function Head({ item, children }: { item: Row; children?: ReactNode }) {
    const { tr, label, moment, lang } = useWords();
    const { channel } = useNames();
    const [priority, tone] = priorityOf(item.criticality);
    return (
        <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-carbon-500">
                <Badge tone={tone}>{label(PRIORITY, priority)}</Badge>
                <span>{channel(item.channel)}</span>
                {item.tag && <span>· {label(TAGS, item.tag)}</span>}
                <span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden />{moment(item.created_at)}</span>
            </div>
            <h3 dir="auto" className="mt-2 font-medium text-carbon-900 [overflow-wrap:anywhere]">{(item.title && localize(item.title, lang)) ?? tr('A message that needs a look', 'رسالة تحتاج مراجعة')}</h3>
            {children}
            {(item.link || item.conversation_id) && <Link href={item.link ?? `/inbox?conversation=${item.conversation_id}`} className="mt-2 inline-block text-body-sm font-medium text-carbon-600 underline underline-offset-2 hover:text-carbon-900">{item.link ? tr('Open it', 'فتح') : tr('Open the conversation', 'فتح المحادثة')}</Link>}
        </>
    );
}

/** The channels, what each one asks for, and the decision on it. What was decided stays there while it can be taken back. */
function ApprovalScene({ groups, stats, children }: { groups: Group[]; stats: Row; children: ReactNode }) {
    const { tr, num } = useWords();
    const [item, pick] = usePicked(groups.flatMap((g) => g.items));
    return (
        <Stage
            id="approvals" label={tr('what waits for a decision, by channel', 'ما ينتظر القرار حسب القناة')} list={children} empty={groups.length ? undefined : <></>}
            kpis={<Strip items={[
                { label: tr('In the queue', 'في الانتظار'), value: num(stats.in_queue), tone: stats.in_queue ? 'warn' : 'good' }, { label: tr('Said yes to', 'نسبة القبول'), value: `${num(stats.approval_rate)}%`, note: tr(`${num(stats.decisions)} decided`, `${num(stats.decisions)} قرارًا`) },
                { label: tr('Without asking', 'دون سؤال'), value: `${num(stats.automation_rate)}%`, note: tr('in 30 days', 'في 30 يومًا') },
            ]} />}
            scene={<GroupTree groups={groups} core={{ value: num(stats.in_queue), label: tr('wait for you', 'بانتظارك'), lit: stats.in_queue ? 3 : 1 }} picked={item?.id} onPick={pick} none={tr('Nothing here.', 'لا شيء هنا.')} />}
            panel={<Details item={item} eyebrow={item?.id.startsWith('done-') ? tr('Already decided', 'تم القرار فيه') : tr('The AI suggests', 'اقتراح الذكاء الاصطناعي')} />}
        />
    );
}

export function Approvals({ data, error, reload }: Hub) {
    const { tr, label, num, moment, lang } = useWords();
    const { why, channel } = useNames();
    const manager = useIsManager();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    // One key for one decision: pressed again after a lost answer, it is still the same decision.
    const keys = useRef<Record<string, string>>({});
    if (!data) return <Loading error={error} reload={reload} />;
    const decide = (item: Row, decision: 'approve' | 'reject', note?: string) => hub('decide', { intake_id: item.id, decision, note, decision_token: (keys.current[`${item.id}:${decision}`] ??= crypto.randomUUID()) });
    const approve = (item: Row) => void run(`approve:${item.id}`, () => decide(item, 'approve')).then((r) => {
        if (r) {
            const failed = (r.actions as Row[] | undefined)?.filter((a) => a.status === 'failed').length ?? 0;
            notice(failed ? tr('Approved, but a part of it did not work. See below what went wrong.', 'تمت الموافقة، لكن جزءًا منها لم ينجح. السبب موضح بالأسفل.') : tr('Approved and done.', 'تمت الموافقة والتنفيذ.'), !failed);
        }
        reload();
    });
    const reject = (item: Row) => dialogs.form(tr('Reject', 'رفض'), {
        fields: [{ name: 'note', label: ['Why (optional)', 'السبب (اختياري)'], type: 'textarea', rows: 3, hint: ['Only your team sees it. Nothing is sent or created.', 'يراه فريقك فقط. لن يُرسل أو يُنشأ شيء.'] }],
        submit: tr('Reject', 'رفض'), save: ({ note }) => decide(item, 'reject', note), onDone: () => { notice(tr('Rejected. Nothing was done.', 'تم الرفض ولم يُنفذ شيء.')); reload(); },
    });
    const undo = (d: Row) => void run(`undo:${d.id}`, () => hub('revert_decision', { intake_id: d.intake_id })).then((r) => {
        if (r) notice(r.reverted_actions.length ? tr('Taken back.', 'تم التراجع.') : tr('Noted. What was already sent or created cannot be taken back.', 'سُجل التراجع. ما أُرسل أو أُنشئ بالفعل لا يمكن استرجاعه.'), Boolean(r.reverted_actions.length));
        reload();
    });
    const retry = (item: Row, force: boolean) => void run(`retry:${item.id}`, () => hub('retry_action', { intake_id: item.id, force })).then((r) => {
        if (r) {
            const good = r.retried.length > 0 && (r.retried as Row[]).every((a) => a.status !== 'failed');
            notice(good ? tr('It worked this time.', 'نجحت هذه المرة.') : tr('It still does not work.', 'ما زالت لا تنجح.'), good);
        }
        reload();
    });
    const { approvals, failed, decisions, stats } = data;
    const asked = (item: Row): Item => {
        const [priority, tone] = priorityOf(item.criticality);
        return {
            id: item.id, title: (item.title && localize(item.title, lang)) ?? tr('A message that needs a look', 'رسالة تحتاج إلى مراجعة'), status: label(PRIORITY, priority), tone: tone === 'info' ? 'neutral' : tone, when: moment(item.created_at), note: item.said,
            facts: [...(item.actions as Row[]).map((a): [string, ReactNode] => [tr('Would do', 'سينفذ'), label(STEPS, a.type)]), [tr('Why it asks', 'سبب السؤال'), item.reason && label(REASONS, item.reason)], [tr('How sure', 'درجة التأكد'), `${num(item.confidence * 100)}%`]],
            actions: manager && (
                <>
                    <Button size="sm" loading={busy === `approve:${item.id}`} disabled={busy !== null} onClick={() => approve(item)}><Tick size={14} />{tr('Approve this', 'الموافقة عليه')}</Button>
                    <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => reject(item)}><X size={14} />{tr('Reject this', 'رفضه')}</Button>
                </>
            ),
        };
    };
    const back = (decisions as Row[]).filter((d) => d.undo_until);
    const groups: Group[] = [...new Set((approvals as Row[]).map((a) => a.channel as string | null))].map((c) => ({ id: c ?? 'other', title: channel(c), items: (approvals as Row[]).filter((a) => a.channel === c).map(asked) }));
    if (back.length) {
        groups.push({
            id: 'decided', title: tr('Decided just now', 'قرارات حديثة'), icon: Undo2,
            items: back.map((d) => ({
                id: `done-${d.id}`, title: d.title ?? '—', status: label(DECISIONS, d.decision), tone: 'neutral', owner: d.by ?? undefined, when: moment(d.at), note: d.note,
                actions: manager && <Button size="sm" variant="secondary" loading={busy === `undo:${d.id}`} disabled={busy !== null} onClick={() => undo(d)}><Undo2 size={14} />{tr('Take it back', 'التراجع عنه')}</Button>,
            })),
        });
    }
    return (
        <ApprovalScene groups={groups} stats={stats}><div className="space-y-5">
            <Panel title={tr('Waiting for your decision', 'بانتظار قرارك')} sub={tr('The AI suggests, a person decides.', 'الذكاء الاصطناعي يقترح والقرار لشخص.')}>
                {!approvals.length ? <p className="flex items-center gap-2 text-body-sm text-carbon-600"><CheckCircle2 size={18} className="shrink-0 text-success" />{tr('There is nothing to approve.', 'لا يوجد ما يحتاج موافقة.')}</p> : (
                    <ul className="space-y-3">
                        {approvals.map((item: Row) => (
                            <li key={item.id} className="flex flex-col gap-4 rounded-xl border border-carbon-200 p-4 sm:flex-row sm:items-start sm:justify-between">
                                <div className="min-w-0 flex-1">
                                    <Head item={item}>
                                        {item.said && <blockquote dir="auto" className="mt-2 border-s-2 border-carbon-200 ps-3 text-body-sm text-carbon-600 [overflow-wrap:anywhere]">{item.customer && <b className="font-medium">{item.customer}: </b>}{item.said}</blockquote>}
                                        {item.actions.length > 0 && (
                                            <ul className="mt-3 space-y-2 text-body-sm">
                                                {item.actions.map((a: Row, i: number) => <li key={i} className="rounded-lg bg-carbon-50 px-3 py-2"><span className="text-xs text-carbon-500">{label(STEPS, a.type)}</span>{a.text && <p dir="auto" className="mt-0.5 max-h-40 overflow-y-auto whitespace-pre-line text-carbon-800 [overflow-wrap:anywhere]">{a.text}</p>}</li>)}
                                            </ul>
                                        )}
                                        <p className="mt-2 text-xs tabular-nums text-carbon-500">{item.reason && `${label(REASONS, item.reason)} · `}{tr(`${num(item.confidence * 100)}% sure · ${num(item.criticality * 100)}% sensitive`, `الثقة ${num(item.confidence * 100)}% · الحساسية ${num(item.criticality * 100)}%`)}</p>
                                    </Head>
                                </div>
                                {manager && (
                                    <div className="flex shrink-0 gap-2 sm:flex-col">
                                        <Button size="sm" aria-label={`${tr('Approve', 'موافقة')}: ${item.title ?? ''}`} loading={busy === `approve:${item.id}`} disabled={busy !== null} onClick={() => approve(item)}><Tick size={14} />{tr('Approve', 'موافقة')}</Button>
                                        <Button size="sm" variant="secondary" aria-label={`${tr('Reject', 'رفض')}: ${item.title ?? ''}`} disabled={busy !== null} onClick={() => reject(item)}><X size={14} />{tr('Reject', 'رفض')}</Button>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                {stats.in_queue > approvals.length && <p className="mt-3 text-xs text-carbon-500">{tr(`${num(stats.in_queue - approvals.length)} more are waiting behind these.`, `يوجد ${num(stats.in_queue - approvals.length)} طلبات أخرى بعد هذه.`)}</p>}
                {!manager && approvals.length > 0 && <p className="mt-3 text-xs text-carbon-500">{tr('A shift manager or an admin decides.', 'القرار لمدير الوردية أو مدير المساحة.')}</p>}
            </Panel>
            {failed.length > 0 && (
                <Panel title={tr('Did not work', 'لم تنجح')} sub={tr('From the last 7 days.', 'من آخر 7 أيام.')}>
                    <ul className="space-y-3">
                        {failed.map((item: Row) => {
                            const broken = (item.results as Row[]).filter((r) => r.status === 'failed');
                            const spent = item.retry_count >= 3;
                            const lasting = broken.every((r) => r.permanent);
                            return (
                                <li key={item.id} className="flex flex-col gap-3 rounded-xl border border-carbon-200 p-4 sm:flex-row sm:items-start sm:justify-between">
                                    <div className="min-w-0 flex-1"><Head item={item}><ul className="mt-2 space-y-1 text-body-sm text-carbon-600">{broken.map((r, i) => <li key={i}><b className="font-medium text-carbon-800">{label(STEPS, r.type)}:</b> {r.type.includes('reply') || !r.detail || /^(engine|could)/.test(r.detail) ? why(r.detail) : tr('Something went wrong.', 'حدث خطأ.')}</li>)}</ul></Head></div>
                                    {(admin || !(spent || lasting)) && <Button size="sm" variant="secondary" className="shrink-0 self-start" aria-label={`${tr('Try again', 'إعادة المحاولة')}: ${item.title ?? ''}`} loading={busy === `retry:${item.id}`} onClick={() => retry(item, spent || lasting)}><RotateCcw size={14} />{tr('Try again', 'إعادة المحاولة')}</Button>}
                                </li>
                            );
                        })}
                    </ul>
                </Panel>
            )}
            <Panel title={tr('Decisions', 'القرارات')}>
                {!decisions.length ? <p className="text-body-sm text-carbon-500">{tr('Who approved or rejected what is kept here.', 'يُحفظ هنا من وافق ومن رفض وعلى ماذا.')}</p> : (
                    <ol className="divide-y divide-carbon-100 text-body-sm">
                        {decisions.map((d: Row) => (
                            <li key={d.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                                <div className="min-w-0 flex-1 basis-56">
                                    <p dir="auto" className="[overflow-wrap:anywhere]"><b className="font-medium">{label(DECISIONS, d.decision)}</b> {d.title}</p>
                                    {d.note && <p dir="auto" className="text-carbon-600 [overflow-wrap:anywhere]">{d.note}</p>}
                                    <p className="text-xs text-carbon-500">{d.by ?? tr('Automatic', 'تلقائي')} · {channel(d.channel)} · {moment(d.at)}</p>
                                </div>
                                {manager && d.undo_until && <Button size="sm" variant="ghost" loading={busy === `undo:${d.id}`} aria-label={`${tr('Undo', 'تراجع')}: ${d.title ?? ''}`} onClick={() => undo(d)}><Undo2 size={14} className="rtl:-scale-x-100" />{tr('Undo', 'تراجع')}</Button>}
                            </li>
                        ))}
                    </ol>
                )}
            </Panel>
        </div></ApprovalScene>
    );
}

/** The hub on the first page of the section: four numbers and what to decide first. */
export function HubToday({ data, go }: { data: Row | null; go: (tab: string) => void }) {
    const { tr, num, label } = useWords();
    const admin = useIsAdmin();
    if (!data) return null;
    const { stats, settings, approvals } = data;
    if (!settings.is_enabled && !stats.in_queue) {
        if (!admin) return null;
        return (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-carbon-200 bg-card px-5 py-4 text-body-sm">
                <p className="min-w-0 flex-1 basis-60 text-pretty text-carbon-600">{tr('The hub that reads customer messages is off. Nothing is read or answered by itself.', 'المركز الذي يقرأ رسائل العملاء متوقف. لا شيء يُقرأ أو يُرد عليه تلقائيًا.')}</p>
                <Button size="sm" variant="secondary" onClick={() => go('hub')}>{tr('Set it up', 'إعداده')}</Button>
            </div>
        );
    }
    return (
        <>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent={stats.in_queue ? 'warning' : 'neutral'} icon={ShieldCheck} label={tr('Waiting for approval', 'بانتظار الموافقة')} value={num(stats.in_queue)} />
                <KpiCard accent="neutral" icon={Tick} label={tr('Approved', 'نسبة الموافقة')} value={`${num(stats.approval_rate)}%`} hint={tr(`${num(stats.decisions)} decisions`, `${num(stats.decisions)} قرار`)} />
                <KpiCard accent="neutral" icon={Gauge} label={tr('Done by itself', 'تم تلقائيًا')} value={`${num(stats.automation_rate)}%`} hint={tr('Of the messages in 30 days', 'من رسائل آخر 30 يومًا')} />
                <KpiCard accent="neutral" icon={ListChecks} label={tr('Open tasks', 'مهام مفتوحة')} value={num(stats.tasks_active)} hint={tr(`${num(stats.tasks_done)} finished`, `${num(stats.tasks_done)} منتهية`)} href="/time#tasks" />
            </div>
            {approvals.length > 0 && (
                <Panel title={tr('Decide first', 'ابدأ بهذه القرارات')} action={<Button size="sm" variant="secondary" onClick={() => go('approvals')}>{tr('See all', 'عرض الكل')}</Button>} bodyClassName="px-5 pb-4 pt-1">
                    <ul className="divide-y divide-carbon-100">
                        {approvals.slice(0, 3).map((item: Row) => {
                            const [priority, tone] = priorityOf(item.criticality);
                            return <li key={item.id}><button type="button" onClick={() => go('approvals')} className="flex w-full items-center gap-3 rounded py-3 text-start text-body-sm hover:underline"><Badge tone={tone}>{label(PRIORITY, priority)}</Badge><span dir="auto" className="min-w-0 flex-1 truncate">{item.title ?? item.said ?? '—'}</span></button></li>;
                        })}
                    </ul>
                </Panel>
            )}
        </>
    );
}

/* ── Numbers ──────────────────────────────────────────────────────────── */

const WINDOWS: readonly (readonly [key: string, bucket: string, en: string, ar: string])[] = [['24h', 'hour', '24 hours', '24 ساعة'], ['7d', 'day', '7 days', '7 أيام'], ['14d', 'day', '14 days', '14 يومًا'], ['30d', 'day', '30 days', '30 يومًا'], ['90d', 'week', '90 days', '90 يومًا']];

export function Analytics({ data: page }: { data: Row | null }) {
    const { tr, num, day, label, lang } = useWords();
    const { channel } = useNames();
    const [window, setWindow] = useState('7d');
    const [data, setData] = useState<Row | null>(null);
    const { run } = useRun();
    const [turn, setTurn] = useState(0);
    const [lost, setLost] = useState(false);
    useEffect(() => {
        let live = true;
        const bucket = WINDOWS.find(([key]) => key === window)![1];
        setLost(false);
        void run('numbers', () => hub('get_analytics', { window, bucket, series: ['intake', 'hr_tasks', 'ai_replies', 'governance_blocks'] })).then((r) => { if (live) { if (r) setData(r); else setLost(true); } });
        return () => { live = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [window, turn]);
    const series = data?.series as Record<string, { t: string; count: number }[]> | undefined;
    const sum = (name: string) => (series?.[name] ?? []).reduce((n, p) => n + p.count, 0);
    const nameOf = (t: string) => (t.includes(' ') ? t.slice(5) : day(t));
    const rows = (series?.intake ?? []).map((p, i) => ({ name: nameOf(p.t), values: [p.count, series!.hr_tasks_opened[i]?.count ?? 0] }));
    const busiest = rows.reduce((top, r) => (r.values[0] + r.values[1] > top.count ? { name: r.name, count: r.values[0] + r.values[1] } : top), { name: '—', count: 0 });
    const list = (items: Row[], name: (key: string) => string) => items.map((r) => ({ name: name(r.name), value: r.count, text: num(r.count) }));
    return (
        <div className="space-y-5">
            <div role="group" aria-label={tr('Period', 'الفترة')} className="flex flex-wrap gap-2">
                {WINDOWS.map(([key, , en, ar]) => <Button key={key} size="sm" variant={key === window ? 'primary' : 'secondary'} aria-pressed={key === window} onClick={() => setWindow(key)}>{lang === 'ar' ? ar : en}</Button>)}
            </div>
            {!data ? <Loading error={lost ? tr('The numbers could not be read.', 'تعذرت قراءة الأرقام.') : null} reload={() => setTurn((n) => n + 1)} /> : (
                <Panel title={tr('Messages and tasks', 'الرسائل والمهام')}>
                    <dl className="mb-5 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
                        {([[tr('Read by the hub', 'قرأها المركز'), num(sum('intake'))], [tr('Tasks opened', 'مهام فُتحت'), num(sum('hr_tasks_opened'))], [tr('AI replies', 'ردود الذكاء الاصطناعي'), num(sum('ai_replies'))], [tr('Stopped', 'تم إيقافها'), num(sum('governance_blocks'))], [tr('Busiest', 'الأكثر ازدحامًا'), busiest.count ? `${busiest.name} (${num(busiest.count)})` : '—']] as [string, string][]).map(([name, value]) => <div key={name} className="flex flex-col-reverse justify-end"><dt className="text-xs text-carbon-500">{name}</dt><dd className="text-body font-semibold tabular-nums">{value}</dd></div>)}
                    </dl>
                    {rows.some((r) => r.values.some(Boolean)) ? <Columns title={tr('Messages and tasks over time', 'الرسائل والمهام مع الوقت')} series={[tr('Messages', 'رسائل'), tr('Tasks', 'مهام')]} rows={rows} format={(n) => num(n)} /> : <p className="text-body-sm text-carbon-500">{tr('Nothing came in during this period.', 'لم يصل شيء في هذه الفترة.')}</p>}
                </Panel>
            )}
            {page && (
                <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
                    <Panel title={tr('Why messages were stopped, last 30 days', 'لماذا أُوقفت رسائل، آخر 30 يومًا')}><Bars rows={list(page.blocks, (k) => label(BLOCKS, k))} empty={tr('Nothing was stopped.', 'لم يتم إيقاف شيء.')} /></Panel>
                    <Panel title={tr('What was decided', 'نتيجة القرارات')}><Bars rows={[{ name: tr('Approved', 'موافقة'), value: page.stats.approved, text: num(page.stats.approved) }, { name: tr('Rejected', 'رفض'), value: page.stats.rejected, text: num(page.stats.rejected) }]} empty={tr('Nobody decided about anything yet.', 'لا توجد قرارات بعد.')} /></Panel>
                    <Panel title={tr('Waiting, by channel', 'المنتظر حسب القناة')}><Bars rows={list(page.channels, channel)} empty={tr('There is nothing to approve.', 'لا يوجد ما يحتاج موافقة.')} /></Panel>
                    <Panel title={tr('Open tasks, by priority', 'المهام المفتوحة حسب الأولوية')}><Bars rows={list(page.priorities, (k) => label(PRIORITY, k))} empty={tr('There are no open tasks.', 'لا توجد مهام مفتوحة.')} /></Panel>
                </div>
            )}
            <WhoWrites />
        </div>
    );
}

/** Reads one message, or all conversations nobody has a tag for yet. */
function WhoWrites() {
    const { tr, num, label } = useWords();
    const manager = useIsManager();
    const { busy, run, notice } = useRun();
    const [text, setText] = useState('');
    const [answer, setAnswer] = useState<Row | null>(null);
    const ask = (e: FormEvent) => {
        e.preventDefault();
        void run('classify', () => hub('classify_contact', { content: text })).then((r) => r && setAnswer(r));
    };
    const tagAll = () => void run('tags', () => hub('backfill_tags', { limit: 25 })).then((r) => r && notice(
        r.quota_reached ? tr('The AI allowance of this month is used up.', 'انتهى رصيد الذكاء الاصطناعي لهذا الشهر.') : r.scanned ? tr(`${num(r.tagged)} of ${num(r.scanned)} conversations have a tag now.`, `أصبح لعدد ${num(r.tagged)} من ${num(r.scanned)} محادثة تصنيف.`) : tr('Every conversation has a tag already.', 'لكل المحادثات تصنيف بالفعل.'), !r.quota_reached,
    ));
    return (
        <Panel title={tr('Who is writing?', 'من يكتب؟')} sub={tr('Paste a message and the AI says whether it comes from a new lead, a customer or a colleague.', 'الصق رسالة ويحدد الذكاء الاصطناعي هل هي من عميل محتمل أو عميل حالي أو زميل.')}>
            <form onSubmit={ask} className="space-y-3">
                <TextArea required dir="auto" rows={3} maxLength={5000} aria-label={tr('Message to read', 'الرسالة المطلوب قراءتها')} value={text} onChange={(e) => setText(e.target.value)} className={cn(inputClass, 'py-2')} />
                <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" loading={busy === 'classify'}>{tr('Read it', 'قراءة')}</Button>
                    {manager && <Button type="button" size="sm" variant="secondary" loading={busy === 'tags'} onClick={tagAll}>{tr('Tag the next 25 conversations', 'تصنيف 25 محادثة تالية')}</Button>}
                </div>
            </form>
            {answer && <div role="status" className="mt-3 rounded-lg bg-carbon-50 px-3 py-2 text-body-sm">{answer.ai_failure ? aiNote(tr, answer) : <><b className="font-medium">{label(TAGS, answer.tag)}</b> · {tr(`${num(answer.confidence * 100)}% sure`, `الثقة ${num(answer.confidence * 100)}%`)}{answer.reasoning && <p dir="auto" className="text-carbon-600">{answer.reasoning}</p>}</>}</div>}
        </Panel>
    );
}

/* ── Settings ─────────────────────────────────────────────────────────── */

const MODES: readonly (readonly [key: string, en: string, ar: string, hintEn: string, hintAr: string])[] = [
    ['lenient', 'Lenient', 'متساهل', 'Does more by itself, asks less.', 'ينفذ أكثر بنفسه ويسأل أقل.'], ['balanced', 'Balanced', 'متوازن', 'Asks about sensitive matters.', 'يسأل في الأمور الحساسة.'], ['strict', 'Strict', 'صارم', 'Asks about almost everything.', 'يسأل في كل شيء تقريبًا.'],
];
const CHANNELS = ['whatsapp', 'messenger', 'instagram', 'telegram', 'sms', 'email', 'x'];
type Limit = readonly [key: string, en: string, ar: string, min: number, max: number];
const LIMITS: readonly Limit[] = [
    ['reply_debounce_seconds', 'Wait before reading (seconds)', 'الانتظار قبل القراءة (ثانية)', 0, 30], ['rate_limit_max_replies', 'Most replies in a short time', 'أقصى ردود في وقت قصير', 0, 1000], ['rate_limit_window_seconds', 'That short time (seconds)', 'الوقت القصير (ثانية)', 0, 3600],
    ['anti_loop_max_intakes', 'Most messages before a pause', 'أقصى رسائل قبل التوقف', 1, 500], ['anti_loop_window_seconds', 'Counted over (seconds)', 'محسوبة خلال (ثانية)', 60, 3600], ['pending_expiry_minutes', 'An approval ends after (minutes)', 'تنتهي الموافقة بعد (دقيقة)', 60, 43_200], ['max_reply_chars', 'Longest reply (characters)', 'أطول رد (حرف)', 1, 20_000],
];
const KEYS = ['is_enabled', 'ops_mode', 'auto_execute', 'auto_reply_enabled', 'chat_orders_enabled', 'confidence_threshold', 'enabled_channels', 'blocked_reply_patterns', ...LIMITS.map(([key]) => key)];

function Switch({ name, hint, on, onChange }: { name: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
    return (
        <label className="flex cursor-pointer items-start gap-3">
            <Check type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 shrink-0" />
            <span className="min-w-0"><span className="block text-sm font-medium text-carbon-800">{name}</span><span className="block text-pretty text-xs text-carbon-500">{hint}</span></span>
        </label>
    );
}

export function HubSettings({ data, error, reload, setData }: Hub) {
    if (!data) return <Loading error={error} reload={reload} />;
    return <SettingsForm saved={data.settings} onSaved={(settings) => { setData({ ...data, settings }); reload(); }} />;
}

function SettingsForm({ saved, onSaved }: { saved: Row; onSaved: (settings: Row) => void }) {
    const { tr, num, lang } = useWords();
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    // The page is read again now and then. What somebody is changing here stays.
    const [mine, setMine] = useState<Row>({});
    const s: Row = { ...saved, ...mine };
    const set = (part: Row) => setMine((all) => ({ ...all, ...part }));
    const words: string[] = s.blocked_reply_patterns ?? [];
    const channels: string[] = s.enabled_channels ?? [];
    const value = (key: string, of: Row) => (key === 'enabled_channels' ? [...(of[key] ?? [])].sort() : key === 'blocked_reply_patterns' ? (of[key] ?? []).map((w: string) => w.trim()).filter(Boolean) : of[key]);
    const changed = KEYS.filter((key) => JSON.stringify(value(key, s)) !== JSON.stringify(value(key, saved)));
    const done = tr('Saved.', 'تم الحفظ.');
    const send = (more: object = {}) => hub('save_settings', { settings: Object.fromEntries(changed.map((key) => [key, value(key, s)])), ...more });
    const after = () => { onSaved({ ...s, blocked_reply_patterns: value('blocked_reply_patterns', s) }); setMine({}); };
    const save = (e: FormEvent) => {
        e.preventDefault();
        if (changed.includes('is_enabled') && !s.is_enabled) {
            dialogs.confirm(tr('Switch the hub off?', 'إيقاف المركز؟'), tr('Customer messages will still arrive, but nothing reads or answers them until a person does.', 'ستصل رسائل العملاء، لكن لن يقرأها أو يرد عليها شيء حتى يفعل ذلك موظف.'), tr('Switch it off', 'إيقاف'), () => send({ i_understand_inbound_will_queue: true }), after);
            return;
        }
        void run('save', send, done).then((r) => r && after());
    };
    return (
        <form onSubmit={save} className="space-y-5">
            <Panel title={tr('Reading customer messages', 'قراءة رسائل العملاء')}>
                <Switch name={tr('The hub is on', 'المركز يعمل')} hint={tr('Every new message is read by AI, which uses your AI allowance. Off, nothing is read and nothing is spent.', 'يقرأ الذكاء الاصطناعي كل رسالة جديدة ويُخصم ذلك من رصيدك. وعند الإيقاف لا يُقرأ شيء ولا يُصرف شيء.')} on={s.is_enabled} onChange={(is_enabled) => set({ is_enabled })} />
            </Panel>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('What it may do alone', 'ما يفعله وحده')}>
                    <div className="space-y-5">
                        <fieldset>
                            <legend className="mb-2 text-sm font-medium text-carbon-800">{tr('How careful', 'مستوى الحذر')}</legend>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                {MODES.map(([key, en, ar, hintEn, hintAr]) => (
                                    <label key={key} className={cn('cursor-pointer rounded-xl border p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/30', s.ops_mode === key ? 'border-carbon-900 bg-carbon-50' : 'border-carbon-200 hover:border-carbon-300')}>
                                        <Check type="radio" name="ops_mode" value={key} checked={s.ops_mode === key} onChange={() => set({ ops_mode: key })} className="sr-only" />
                                        <span className="block text-sm font-medium">{lang === 'ar' ? ar : en}</span><span className="mt-0.5 block text-xs text-carbon-500">{lang === 'ar' ? hintAr : hintEn}</span>
                                    </label>
                                ))}
                            </div>
                        </fieldset>
                        <Switch name={tr('Answer customers', 'الرد على العملاء')} hint={tr('Off, it only prepares drafts and nothing is sent by itself.', 'عند الإيقاف يجهز مسودات فقط ولا يُرسل شيء تلقائيًا.')} on={s.auto_reply_enabled} onChange={(auto_reply_enabled) => set({ auto_reply_enabled })} />
                        <Switch name={tr('Do what it is sure about', 'تنفيذ ما هو متأكد منه')} hint={tr('Off, every suggestion waits for a person.', 'عند الإيقاف ينتظر كل اقتراح موظفًا.')} on={s.auto_execute} onChange={(auto_execute) => set({ auto_execute })} />
                        <Switch name={tr('Take orders in the chat', 'استقبال الطلبات في المحادثة')} hint={tr('It collects the details and places the order after the customer confirms the summary.', 'يجمع التفاصيل ويسجل الطلب بعد أن يؤكد العميل الملخص.')} on={s.chat_orders_enabled} onChange={(chat_orders_enabled) => set({ chat_orders_enabled })} />
                        <div className={cn(s.ops_mode !== 'balanced' && 'opacity-60')}>
                            <label htmlFor="hub-sure" className="mb-1.5 flex justify-between text-sm font-medium text-carbon-800">{tr('How sure it must be', 'درجة التأكد المطلوبة')}<span className="tabular-nums">{num(Math.round(s.confidence_threshold * 100))}%</span></label>
                            <Range id="hub-sure" min={0} max={100} disabled={s.ops_mode !== 'balanced'} value={Math.round(s.confidence_threshold * 100)} onChange={(e) => set({ confidence_threshold: Number(e.target.value) / 100 })} className="w-full" />
                            <p className="text-pretty text-xs text-carbon-500">{s.ops_mode === 'balanced' ? tr('Below this, it waits for a person.', 'أقل من ذلك ينتظر موظفًا.') : tr('Only for Balanced. Lenient uses 50% and Strict 90%.', 'للوضع المتوازن فقط. المتساهل 50% والصارم 90%.')}</p>
                        </div>
                    </div>
                </Panel>
                <Panel title={tr('Where it listens', 'أين يستمع')} sub={tr('WhatsApp, Messenger and Instagram start on. A mailbox holds much that is not from customers.', 'يبدأ واتساب وماسنجر وإنستجرام مفعّلين. البريد فيه رسائل كثيرة ليست من عملاء.')}>
                    <div className="flex flex-wrap gap-x-5 gap-y-3">
                        {CHANNELS.map((c) => <label key={c} className="flex items-center gap-2 text-sm"><Check type="checkbox" checked={channels.includes(c)} onChange={() => set({ enabled_channels: channels.includes(c) ? channels.filter((x) => x !== c) : [...channels, c] })} />{channelName(c, lang)}</label>)}
                    </div>
                    <p className="mt-4 flex items-start gap-2 text-pretty text-xs text-carbon-500"><Plug size={14} className="mt-px shrink-0" /><span>{tr('Tone, opening hours and what it should know are set in the inbox, under AI Agent.', 'الأسلوب وساعات العمل وما يجب أن يعرفه تُضبط من صندوق الوارد، من وكيل الذكاء الاصطناعي.')} <Link href="/inbox" className="font-medium underline underline-offset-2">{tr('Open the inbox', 'فتح صندوق الوارد')}</Link></span></p>
                </Panel>
            </div>
            <Panel title={tr('Limits', 'الحدود')} sub={tr('They stop a conversation that runs in circles, and words that must never leave.', 'توقف المحادثة التي تدور في حلقة، والكلام الذي لا يجب أن يخرج.')}>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {LIMITS.map(([key, en, ar, min, max]) => <label key={key} className="flex flex-col justify-between gap-1.5 text-sm font-medium text-carbon-800">{lang === 'ar' ? ar : en}<NumberInput required min={min} max={max} step={1} value={s[key]} onChange={(e) => set({ [key]: e.target.value === '' ? '' : Number(e.target.value) })} className={cn(inputClass, 'h-10 font-normal tabular-nums')} /></label>)}
                </div>
                <label className="mt-4 block space-y-1.5 text-sm font-medium text-carbon-800">{tr('Words that must not be in a reply, one on each line', 'كلمات ممنوعة في الرد، كلمة في كل سطر')}<TextArea dir="auto" rows={3} value={words.join('\n')} onChange={(e) => set({ blocked_reply_patterns: e.target.value.split('\n') })} className={cn(inputClass, 'py-2 font-normal')} /></label>
                <p className="mt-1.5 text-xs text-carbon-500">{tr('Card numbers, national numbers and secret keys are always held back.', 'أرقام البطاقات والأرقام القومية والمفاتيح السرية ممنوعة دائمًا.')}</p>
            </Panel>
            <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" loading={busy === 'save'} disabled={!changed.length}>{tr('Save', 'حفظ')}</Button>
                {changed.length > 0 && <p role="status" className="text-body-sm text-carbon-500">{tr('You have changes that are not saved.', 'توجد تعديلات غير محفوظة.')}</p>}
            </div>
        </form>
    );
}
