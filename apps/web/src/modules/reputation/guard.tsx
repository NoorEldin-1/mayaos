'use client';

import { askFirst } from '@components/UI/Ask';
import { Check, Select } from '@components/Controls';
import axios from 'axios';
import { Eye, EyeOff, Pencil, Plus, Radar, ShieldCheck, Swords, Tag, Target } from 'lucide-react';
import Link from 'next/link';
import { ReactNode } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Bars, inputClass, Loading, Option, patch, Row, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords } from '../kit';
import { reputation } from './parts';

const LEVELS: readonly Option[] = [['aligned', ['In line', 'متوافق']], ['normal', ['Normal', 'طبيعي']], ['watch', ['Keep an eye on it', 'يحتاج متابعة']], ['warning', ['Drifting apart', 'يبتعد']], ['crisis', ['Far apart', 'بعيد جدًا']]];
const LEVEL: Record<string, Tone> = { aligned: 'good', normal: 'good', watch: 'neutral', warning: 'warn', crisis: 'bad' };
const STATUSES: readonly Option[] = [
    ['pending_approval', ['Waiting for approval', 'بانتظار الموافقة']], ['sending', ['Being sent', 'جارٍ الإرسال']], ['sent', ['Sent', 'أُرسل']], ['approved', ['Approved', 'تمت الموافقة']], ['rejected', ['Rejected', 'مرفوض']], ['expired', ['Expired', 'انتهت مدته']],
    ['orphaned', ['Not asked: too many wait', 'لم يُطلب: الطلبات المعلقة كثيرة']], ['detected', ['Seen', 'تم رصده']], ['executing', ['Drafts are ready', 'المسودات جاهزة']], ['completed', ['Done', 'انتهى']], ['executed', ['Done', 'تم']], ['predicted', ['Expected', 'متوقع']],
];
const STATUS: Record<string, Tone> = { pending_approval: 'warn', sent: 'good', approved: 'good', executing: 'good', executed: 'good', completed: 'good', rejected: 'neutral', expired: 'neutral', orphaned: 'bad' };
const OFFERS: readonly Option[] = [['discount', ['Discount', 'خصم']], ['free_month', ['Free month', 'شهر مجاني']], ['upgrade', ['Upgrade', 'ترقية']], ['refund', ['Refund', 'استرداد']], ['gift', ['Gift', 'هدية']]];
const SIGNALS: readonly Option[] = [['cancel_intent', ['Wants to cancel', 'يريد الإلغاء']], ['competitor_mention', ['Talks about a competitor', 'يذكر منافسًا']], ['refund_demand', ['Wants the money back', 'يطلب استرداد المبلغ']], ['legal_threat', ['Threatens legal steps', 'يهدد بإجراء قانوني']], ['repeated_complaint', ['Complained before', 'اشتكى من قبل']], ['public_threat', ['Wants to write about it', 'ينوي النشر عن ذلك']]];
const TROUBLES: readonly Option[] = [['outage', ['Service is down', 'توقف الخدمة']], ['bug', ['Faults', 'أعطال']], ['pricing_outrage', ['Anger about prices', 'غضب من الأسعار']], ['customer_service_fail', ['Bad service', 'خدمة سيئة']], ['security_incident', ['Security', 'مشكلة أمان']], ['feature_missing', ['Something is missing', 'ميزة ناقصة']], ['other', ['Other', 'أخرى']]];
const CHANGES: readonly Option[] = [
    ['price_increase', ['Prices went up', 'ارتفعت الأسعار']], ['price_decrease', ['Prices went down', 'انخفضت الأسعار']], ['tier_added', ['New package', 'باقة جديدة']], ['tier_removed', ['Package removed', 'أُلغيت باقة']], ['promotion_started', ['Offer started', 'بدأ عرض']],
    ['promotion_ended', ['Offer ended', 'انتهى عرض']], ['feature_repositioning', ['Features moved', 'نُقلت المزايا']], ['strategy_shift', ['New strategy', 'استراتيجية جديدة']],
];
const GAPS: readonly Option[] = [['detected', ['New', 'جديدة']], ['in_roadmap', ['Planned', 'في الخطة']], ['built', ['We have it', 'أصبحت لدينا']], ['dismissed', ['Not for us', 'لا تناسبنا']]];
const ACTIONS: readonly Option[] = [['build', ['Build it', 'نفّذها']], ['partial_build', ['Build a part of it', 'نفّذ جزءًا منها']], ['partner', ['Find a partner', 'ابحث عن شريك']], ['ignore', ['Leave it', 'اتركها']]];
/** Why nothing came of a press, in the words of the person who pressed. */
const WHY: readonly Option[] = [
    ['sentiment_not_angry', ['This customer is not angry enough for an offer.', 'هذا العميل ليس غاضبًا لدرجة تحتاج عرضًا.']], ['delinquent_excluded', ['No offer: this customer is unlikely to pay what they owe.', 'لا يوجد عرض: هذا العميل عليه مستحقات وغالبًا لن يسددها.']],
    ['ltv_below_minimum', ['No offer: this customer spent less than 100 so far.', 'لا يوجد عرض: إجمالي مشتريات العميل أقل من 100.']], ['cooldown_active', ['This customer had an offer in the last 30 days, or for this ticket.', 'حصل هذا العميل على عرض خلال آخر 30 يومًا أو على هذه التذكرة.']],
    ['ai_unavailable', ['The AI did not answer. Try again in a minute.', 'لم يرد الذكاء الاصطناعي. حاول مرة أخرى بعد دقيقة.']], ['paused_for_shield_recovery', ['Paused: look after your own customers first.', 'متوقف مؤقتًا: اهتم بعملائك أولًا.']],
    ['no_competitors', ['Add a competitor first.', 'أضف منافسًا أولًا.']], ['no_pricing_url', ['Add the address of a competitor’s price page first.', 'أضف أولًا عنوان صفحة أسعار أحد المنافسين.']], ['limit_reached', ['Your plan suggests no more than these.', 'وصلت إلى حد الاقتراحات في باقتك.']],
];
const FULL: Row = { too_many_waiting: 1, same_type_today: 1, too_many_this_hour: 1, too_many_today: 1 };

function Line({ title, status, aside, children, end }: { title: ReactNode; status?: string; aside?: ReactNode; children?: ReactNode; end?: ReactNode }) {
    const { label } = useWords();
    return (
        <li className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-56">
                <div className="flex flex-wrap items-center gap-2"><b dir="auto" className="min-w-0 text-body-sm [overflow-wrap:anywhere]">{title}</b>{status && <Badge tone={STATUS[status] ?? 'neutral'}>{label(STATUSES, status)}</Badge>}{aside}</div>
                {children}
            </div>
            {end && <div className="flex shrink-0 flex-wrap gap-2">{end}</div>}
        </li>
    );
}

/** Customers who may leave, and what goes on at the competitors. Whatever goes out waits for a yes in the operations hub. */
export default function Guard() {
    const { tr, say, num, money, label, day, moment } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { data, error, reload } = useApi<Row>('/api/reputation/guard');
    if (!data) return <Loading error={error} reload={reload} />;
    const { overview, limits, competitors } = data;
    const { shield, sword, governance } = overview;
    const drift = shield.latest_drift_snapshot;
    const failed = tr('The AI did not answer. Try again in a minute.', 'لم يرد الذكاء الاصطناعي. حاول مرة أخرى بعد دقيقة.');
    const ask = (action: string, done: (r: Row) => string) =>
        void run(action, () => reputation(action)).then((r) => {
            if (!r) return;
            if (r.ai_failure) notice(failed, false);
            else if (r.reason) notice(FULL[r.reason] ? tr('Too many suggestions were made already. Decide about those first.', 'توجد اقتراحات كثيرة بالفعل. قرر فيها أولًا.') : label(WHY, r.reason), false);
            else notice(done(r));
            reload();
        });
    const work = (action: string, icon: ReactNode, text: string, done: (r: Row) => string, on: boolean) =>
        on ? <Button size="sm" variant="secondary" loading={busy === action} disabled={busy !== null} onClick={() => ask(action, done)}>{icon}{text}</Button> : <Badge>{tr('Not in your plan', 'غير متاح في باقتك')}</Badge>;
    const quiet = (text: string) => <p className="text-pretty text-body-sm text-carbon-500">{text}</p>;
    const said = (text?: string | null, extra?: string) => text && <p dir="auto" className={cn('mt-1.5 whitespace-pre-line text-body-sm text-carbon-700 [overflow-wrap:anywhere]', extra)}>{text}</p>;

    const offer = () =>
        dialogs.form(tr('Win a customer back', 'استعادة عميل'), {
            fields: [
                { name: 'ticket_id', label: ['Number of the ticket', 'رقم التذكرة'], hint: ['The last message of the customer is read.', 'تُقرأ آخر رسالة من العميل.'] },
                { name: 'message', label: ['Or what the customer wrote', 'أو ما كتبه العميل'], type: 'textarea' },
            ],
            submit: tr('Read it', 'اقرأها'), save: ({ ticket_id, message }: Row) => reputation('trigger_recovery', { ticket_id: String(ticket_id ?? '').replace(/^#/, '') || null, message: message || null }),
            onDone: (r: Row) => { notice(r.action === 'asked' ? tr('An offer waits for approval in the operations hub.', 'يوجد عرض بانتظار الموافقة في مركز العمليات.') : label(WHY, r.reason), r.action === 'asked'); reload(); },
        });
    const add = (c?: Row) =>
        dialogs.form(c ? c.name : tr('Add a competitor', 'إضافة منافس'), {
            fields: [
                ...(c ? [] : [{ name: 'name', label: ['Name', 'الاسم'], required: true, hint: ['As people write it: opinions are searched for this name.', 'كما يكتبه الناس: يُبحث عن هذا الاسم في الآراء.'] } as const, { name: 'url', label: ['Website', 'الموقع'] } as const]),
                { name: 'pricing_url', label: ['Address of their price page', 'عنوان صفحة أسعارهم'], type: 'url' as const, hint: ['Starts with https://', 'يبدأ بـ https://'] },
            ],
            initial: c ? { pricing_url: c.pricing_url } : {}, save: (values: Row) => reputation('add_competitor', c ? { ...values, name: c.name } : values),
            onDone: (r: Row) => { notice(r.competitor_status === 'duplicate' ? tr('This one is in the list already.', 'هذا المنافس موجود في القائمة بالفعل.') : tr('Saved.', 'تم الحفظ.')); reload(); },
        });
    const discard = (c: Row) =>
        dialogs.form(tr('Remove for good', 'حذف نهائي'), {
            fields: [{ name: 'discard_reason', label: ['Why', 'السبب'], required: true, hint: ['It is not suggested again. What was seen of them is deleted.', 'لن يُقترح مرة أخرى، وسيُحذف كل ما رُصد عنه.'] }],
            submit: tr('Remove', 'حذف'), save: (values: Row) => reputation('remove_competitor', { ...values, competitor_id: c.id, mode: 'permanent_discard' }), onDone: reload,
        });
    const set = (key: string, input: Row, action = 'add_competitor') => void run(key, () => reputation(action, input), tr('Saved.', 'تم الحفظ.')).then((r) => r && reload());

    if (!limits.shield) {
        return (
            <Panel title={tr('Protect and compete', 'الحماية والمنافسة')}>
                <p className="text-pretty text-body-sm text-carbon-600">{tr('Win back customers who are about to leave, and see where your competitors let theirs down. This is not part of your plan.', 'استعد العملاء الذين على وشك المغادرة، واعرف أين يقصّر منافسوك. هذا غير متاح في باقتك الحالية.')}</p>
                {admin && <Link href="/billing" className="mt-3 inline-block text-body-sm underline underline-offset-2">{tr('See the plans', 'عرض الباقات')}</Link>}
            </Panel>
        );
    }
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <Panel title={tr('How it works', 'طريقة العمل')} className="lg:col-span-2">
                <div className="space-y-3 text-body-sm text-carbon-700">
                    <p className="text-pretty">{tr('The AI looks and suggests. Nothing reaches a customer or the public before a manager approves it, and no money is spent on ads.', 'الذكاء الاصطناعي يبحث ويقترح فقط. لا يصل شيء إلى عميل أو إلى الجمهور قبل موافقة مدير، ولا تُصرف أموال على الإعلانات.')}</p>
                    {governance.pending_ops_intake > 0 && <p><Link href="/operations-hub#approvals" className="font-medium underline underline-offset-2">{tr(`${num(governance.pending_ops_intake)} waiting for approval`, `${num(governance.pending_ops_intake)} بانتظار الموافقة`)}</Link></p>}
                    {sword.offensive_paused_until && <p role="status" className="rounded-lg bg-warning-bg px-3 py-2">{tr(`Campaigns against competitors are paused until ${day(sword.offensive_paused_until)}: what customers say is too far from what you promise.`, `الحملات الموجهة للمنافسين متوقفة حتى ${day(sword.offensive_paused_until)}: ما يقوله العملاء بعيد جدًا عما تعد به.`)}</p>}
                    <label className="flex items-start gap-3 border-t border-carbon-100 pt-3">
                        <Check type="checkbox" className="mt-0.5" checked={overview.background} disabled={!admin || busy !== null} onChange={(e) => { const enabled = e.target.checked; void run('background', () => axios.put('/api/reputation/guard', { enabled }), enabled ? tr('Switched on.', 'تم التشغيل.') : tr('Switched off.', 'تم الإيقاف.')).then((r) => r && reload()); }} />
                        <span><span className="font-medium text-carbon-900">{tr('Look by itself every hour', 'البحث تلقائيًا كل ساعة')}</span><span className="block text-xs text-carbon-500">{tr('Reads unhappy tickets and opinions about competitors. It uses the AI allowance of your plan.', 'يقرأ التذاكر الغاضبة والآراء عن المنافسين، ويستهلك من رصيد الذكاء الاصطناعي في باقتك.')}{!admin && ` ${tr('Only an admin can change this.', 'المدير العام فقط يمكنه تغيير ذلك.')}`}</span></span>
                    </label>
                </div>
            </Panel>

            <Panel
                title={tr('Promise and reality', 'الوعد والواقع')} sub={tr('How far what customers say is from what you say about yourself', 'المسافة بين كلام العملاء وكلامك عن نفسك')}
                action={work('detect_semantic_drift', <Radar size={15} />, tr('Compare', 'قارن'), () => tr('Compared.', 'تمت المقارنة.'), true)}
            >
                {!drift ? quiet(tr('Needs a few posts or knowledge texts of yours, and a few opinions.', 'يحتاج إلى بعض منشوراتك أو نصوص المعرفة لديك، وبعض الآراء.')) : (
                    <div className="space-y-3">
                        <Bars of={100} empty="" rows={[{ name: tr('Distance', 'المسافة'), value: Math.min(100, Math.round(drift.overall_drift * 100)), text: `${num(Math.min(100, Math.round(drift.overall_drift * 100)))}%` }]} />
                        <div className="flex flex-wrap items-center gap-2"><Badge tone={LEVEL[drift.level]}>{label(LEVELS, drift.level)}</Badge><span className="text-xs text-carbon-500">{moment(drift.created_at)}</span></div>
                        {drift.top_gap_keywords.length > 0 && <p dir="auto" className="text-body-sm text-carbon-700">{tr('Customers talk about', 'يتحدث العملاء عن')}: {drift.top_gap_keywords.join(tr(', ', '، '))}</p>}
                    </div>
                )}
            </Panel>

            <Panel
                title={tr('Customers who may leave', 'عملاء قد يغادرون')}
                sub={limits.recovery_per_month === null ? undefined : tr(`${num(data.used.recoveries)} of ${num(limits.recovery_per_month)} offers this month`, `${num(data.used.recoveries)} من ${num(limits.recovery_per_month)} عروض هذا الشهر`)}
                action={<Button size="sm" variant="secondary" onClick={offer}><ShieldCheck size={15} />{tr('Win one back', 'استعد عميلًا')}</Button>}
            >
                {!data.offers.length ? quiet(tr('Choose the ticket of an angry customer. The AI writes an apology with a small offer, and a manager decides.', 'اختر تذكرة عميل غاضب. يكتب الذكاء الاصطناعي اعتذارًا مع عرض بسيط، ويقرر المدير.')) : (
                    <ul className="divide-y divide-carbon-100">
                        {data.offers.map((o: Row) => (
                            <Line key={o.id} title={o.customer ?? tr('A customer', 'عميل')} status={o.status} aside={o.ticket_number && <span className="text-xs text-carbon-500">#{o.ticket_number}</span>}>
                                <p className="mt-1 text-xs text-carbon-500">{tr(`${num(Math.round(o.churn_probability * 100))}% may leave`, `احتمال المغادرة ${num(Math.round(o.churn_probability * 100))}%`)} · {label(OFFERS, o.offer_type)} {money(o.offer_value, o.offer_currency)}{o.signals.length > 0 && ` · ${o.signals.map((s: string) => label(SIGNALS, s)).join(tr(', ', '، '))}`}</p>
                                {said(o.message_body, 'line-clamp-4')}
                                {o.status === 'approved' && <p className="mt-1 text-xs text-carbon-600">{tr('It could not be sent from here. A task was added to contact the customer.', 'تعذر الإرسال من هنا، لذلك أُضيفت مهمة للتواصل مع العميل.')}</p>}
                            </Line>
                        ))}
                    </ul>
                )}
            </Panel>

            <Panel
                title={tr('Competitors', 'المنافسون')} className="lg:col-span-2"
                action={<div className="flex flex-wrap gap-2">{limits.auto_competitors !== 0 && work('competitor_auto_discovery', <Target size={15} />, tr('Suggest some', 'اقترح منافسين'), (r) => (r.newly_added ? tr(`${num(r.newly_added)} suggested. Check them first.`, `${num(r.newly_added)} مقترح. راجعهم أولًا.`) : tr('Nobody new.', 'لا يوجد أحد جديد.')), true)}{limits.manual_competitors !== 0 && <Button size="sm" onClick={() => add()}><Plus size={15} />{tr('Add a competitor', 'إضافة منافس')}</Button>}</div>}
            >
                {!competitors.length ? quiet(limits.manual_competitors === 0 ? tr('Your plan does not include watching competitors.', 'باقتك لا تشمل متابعة المنافسين.') : tr('Add the businesses your customers compare you with.', 'أضف الشركات التي يقارنك بها عملاؤك.')) : (
                    <ul className="divide-y divide-carbon-100">
                        {competitors.map((c: Row) => (
                            <Line
                                key={c.id} title={c.name} aside={<>{!c.confirmed && <Badge tone="warn">{tr('Suggested by the AI, not checked', 'اقتراح من الذكاء الاصطناعي، غير مؤكد')}</Badge>}{!c.is_active && <Badge>{tr('Not watched', 'غير متابَع')}</Badge>}</>}
                                end={<>
                                    {!c.confirmed && <Button size="sm" loading={busy === `yes${c.id}`} onClick={() => set(`yes${c.id}`, { name: c.name })}>{tr('This is one', 'نعم منافس')}</Button>}
                                    {c.confirmed && <Button size="sm" variant="ghost" aria-label={`${tr('Price page', 'صفحة الأسعار')}: ${c.name}`} onClick={() => add(c)}><Pencil size={14} />{tr('Price page', 'صفحة الأسعار')}</Button>}
                                    {c.confirmed && (c.is_active ? <Button size="sm" variant="ghost" aria-label={`${tr('Stop watching', 'إيقاف المتابعة')}: ${c.name}`} loading={busy === `off${c.id}`} onClick={() => void askFirst({ title: tr(`Stop watching ${c.name}?`, `إيقاف متابعة ${c.name}؟`), text: tr('Its opinions and prices are no longer collected. You can watch it again later.', 'لن تُجمع الآراء عنه ولا أسعاره، ويمكنك متابعته من جديد لاحقًا.'), action: tr('Stop watching', 'إيقاف المتابعة') }).then((yes) => (yes ? set(`off${c.id}`, { competitor_id: c.id }, 'remove_competitor') : undefined))}><EyeOff size={14} />{tr('Stop watching', 'إيقاف المتابعة')}</Button>
                                        : <Button size="sm" variant="ghost" aria-label={`${tr('Watch again', 'متابعة من جديد')}: ${c.name}`} loading={busy === `on${c.id}`} onClick={() => set(`on${c.id}`, { name: c.name })}><Eye size={14} />{tr('Watch again', 'متابعة من جديد')}</Button>)}
                                    <Button size="sm" variant="ghost" aria-label={`${tr('Remove', 'حذف')}: ${c.name}`} onClick={() => discard(c)}>{tr('Remove', 'حذف')}</Button>
                                </>}
                            >
                                <p className="mt-1 text-xs text-carbon-500">{[c.domain, c.monitoring_state.last_review_scan && tr(`Opinions searched ${moment(c.monitoring_state.last_review_scan)}`, `بُحث في الآراء ${moment(c.monitoring_state.last_review_scan)}`), c.monitoring_state.last_pricing_scan && tr(`Prices read ${moment(c.monitoring_state.last_pricing_scan)}`, `قُرئت الأسعار ${moment(c.monitoring_state.last_pricing_scan)}`)].filter(Boolean).join(' · ') || tr('Not looked at yet', 'لم يُفحص بعد')}</p>
                            </Line>
                        ))}
                    </ul>
                )}
            </Panel>

            <Panel
                title={tr('Unhappy customers of competitors', 'عملاء غاضبون من المنافسين')} sub={tr('From the opinions you collected in the last 3 days', 'من الآراء التي جمعتها خلال آخر 3 أيام')}
                action={work('hunt_competitor_vulnerability', <Swords size={15} />, tr('Search', 'ابحث'), (r) => (r.crises_detected.length ? tr(`${num(r.crises_detected.length)} found.`, `وُجد ${num(r.crises_detected.length)}.`) : tr('Nothing stands out right now.', 'لا يوجد شيء بارز الآن.')), limits.sword_vulnerability)}
            >
                {!data.crises.length ? quiet(tr('When at least 5 people complain about one competitor, a campaign is suggested. It never names them.', 'عندما يشتكي 5 أشخاص على الأقل من منافس واحد، تُقترح حملة لا تذكر اسمه أبدًا.')) : (
                    <ul className="divide-y divide-carbon-100">
                        {data.crises.map((e: Row) => <Line key={e.id} title={e.competitor ?? '—'} status={e.status} aside={<span className="text-xs text-carbon-500">{label(TROUBLES, e.type)} · {tr(`${num(e.mention_count)} complaints`, `${num(e.mention_count)} شكوى`)}</span>}>{said(e.summary)}{e.ad_copy_variants[0] && <blockquote dir="auto" className="mt-2 border-s-2 border-carbon-200 ps-3 text-body-sm text-carbon-600">{e.ad_copy_variants[0]}</blockquote>}</Line>)}
                    </ul>
                )}
            </Panel>

            <Panel
                title={tr('Their prices', 'أسعارهم')} action={work('monitor_pricing', <Tag size={15} />, tr('Read the pages', 'اقرأ الصفحات'), (r) => (r.unreachable.length ? tr(`Could not open: ${r.unreachable.join(', ')}`, `تعذر فتح: ${r.unreachable.join('، ')}`) : r.changes_detected ? tr(`${num(r.changes_detected)} changes.`, `${num(r.changes_detected)} تغيير.`) : r.first_look ? tr('Saved. The next look is compared with this one.', 'تم الحفظ. ستُقارن القراءة التالية بهذه.') : tr('Nothing changed.', 'لم يتغير شيء.')), limits.sword_pricing)}
            >
                {!data.prices.length ? quiet(tr('Give a competitor the address of their price page, and changes are listed here.', 'أضف عنوان صفحة أسعار المنافس لتظهر التغييرات هنا.')) : (
                    <ul className="divide-y divide-carbon-100">{data.prices.map((p: Row) => <Line key={p.id} title={p.competitor ?? '—'} status={p.status} aside={<span className="text-xs text-carbon-500">{label(CHANGES, p.change_type)} · {moment(p.created_at)}</span>}>{said(p.interpretation)}</Line>)}</ul>
                )}
            </Panel>

            <Panel
                title={tr('What they are praised for', 'ما يُمدحون عليه')} action={work('analyze_feature_gap', <Radar size={15} />, tr('Look for gaps', 'ابحث عن الفجوات'), (r) => tr(`${num(r.gaps_detected)} found.`, `وُجد ${num(r.gaps_detected)}.`), limits.sword_feature_gap)}
            >
                {!data.gaps.length ? quiet(tr('What customers like about others and miss here, from good reviews that name a competitor.', 'ما يعجب العملاء عند غيرك وينقصك، من الآراء الجيدة التي تذكر منافسًا.')) : (
                    <ul className="divide-y divide-carbon-100">
                        {data.gaps.map((g: Row) => (
                            <Line
                                key={g.id} title={g.name} aside={<span className="text-xs text-carbon-500">{tr('Weight', 'الأهمية')} {num(Math.round(g.priority_score * 100))}% · {label(ACTIONS, g.suggested_action)}</span>}
                                end={<Select aria-label={`${tr('Status', 'الحالة')}: ${g.name}`} value={g.status} disabled={busy !== null} onChange={(e) => void run(g.id, () => patch(`/api/reputation/guard/gaps/${g.id}`, { status: e.target.value }), tr('Saved.', 'تم الحفظ.')).then((r) => r && reload())} className={cn(inputClass, 'h-9 w-auto')}>{GAPS.map(([key, name]) => <option key={key} value={key}>{say(name)}</option>)}</Select>}
                            >
                                {said(g.reasoning)}
                            </Line>
                        ))}
                    </ul>
                )}
            </Panel>

            <Panel
                title={tr('When they will campaign', 'متى سيطلقون حملاتهم')} action={work('predict_strike', <Target size={15} />, tr('Foresee', 'توقع'), (r) => (r.high_confidence_predictions.length ? tr(`${num(r.high_confidence_predictions.length)} expected.`, `${num(r.high_confidence_predictions.length)} متوقعة.`) : tr('There is not enough history yet.', 'لا يوجد تاريخ كافٍ بعد.')), limits.sword_predict)}
            >
                {!data.strikes.length ? quiet(tr('Needs 15 events of one competitor within two years.', 'يحتاج إلى 15 حدثًا لمنافس واحد خلال عامين.')) : (
                    <ul className="divide-y divide-carbon-100">{data.strikes.map((s: Row) => <Line key={s.id} title={s.competitor ?? '—'} status={s.status} aside={<span className="text-xs text-carbon-500">{tr('Around', 'حوالي')} {day(s.predicted_date)} · {num(Math.round(s.confidence * 100))}%</span>}>{said(s.strategy?.ad_copy_variants?.[0])}</Line>)}</ul>
                )}
            </Panel>

            {data.campaigns.length > 0 && (
                <Panel title={tr('Campaign plans', 'خطط الحملات')} sub={tr('Approved ideas. The post is a draft in Marketing; nothing runs by itself.', 'أفكار تمت الموافقة عليها. المنشور مسودة في التسويق ولا يعمل شيء تلقائيًا.')} className="lg:col-span-2">
                    <ul className="divide-y divide-carbon-100">{data.campaigns.map((c: Row) => <Line key={c.id} title={c.ad_copy ?? '—'} end={c.post_id && <Link href="/marketing" className="text-body-sm underline underline-offset-2">{tr('Open Marketing', 'فتح التسويق')}</Link>}><p dir="auto" className="mt-1 text-xs text-carbon-500">{[moment(c.created_at), c.budget_total !== null && `${tr('Suggested budget', 'ميزانية مقترحة')} ${money(c.budget_total, data.currency)}`, c.targeting_keywords.join(tr(', ', '، '))].filter(Boolean).join(' · ')}</p></Line>)}</ul>
                </Panel>
            )}
        </div>
    );
}
