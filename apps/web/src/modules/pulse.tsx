'use client';

import axios from 'axios';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Empty, Loading, Option, Row, useApi, useDialogs, useIsAdmin, useWords, Words } from './kit';

export const ATTENTION: Record<string, Words> = {
    posts_failed: ['Posts that failed to publish', 'منشورات فشل نشرها'], channels_expired: ['Channels to reconnect', 'قنوات تحتاج إلى إعادة ربط'], automations_failed: ['Automations that failed this week', 'عمليات أتمتة فشلت هذا الأسبوع'],
    tickets_late: ['Tickets waiting too long for a reply', 'تذاكر تأخر الرد عليها'], tasks_late: ['Late tasks', 'مهام متأخرة'], messages_unread: ['Unread conversations', 'محادثات غير مقروءة'], stock_low: ['Products low in stock', 'منتجات مخزونها منخفض'],
    invoices_late: ['Overdue invoices', 'فواتير متأخرة السداد'], contracts_ending: ['Contracts ending within 30 days', 'عقود تنتهي خلال 30 يومًا'], leaves_waiting: ['Leave requests to decide', 'طلبات إجازة بانتظار القرار'], appointments_soon: ['Appointments in the next 24 hours', 'مواعيد خلال 24 ساعة'],
    sites_down: ['Websites that do not open', 'مواقع لا تفتح'], obligations_due: ['Obligations due within 7 days', 'التزامات خلال 7 أيام'], papers_ending: ['Staff papers ended or ending soon', 'وثائق موظفين انتهت أو قاربت'], budgets_over: ['Budgets passed this month', 'ميزانيات تم تجاوزها هذا الشهر'],
    purchases_late: ['Purchases that are late to arrive', 'مشتريات تأخر وصولها'], follow_ups: ['Customers to contact today', 'عملاء موعد متابعتهم حل'], reputation_crisis: ['Sharp rise in negative feedback', 'ارتفاع حاد في الآراء السلبية'],
};
const SECTIONS: Record<string, Words> = {
    content: ['Posts and channels', 'المنشورات والقنوات'], inbox: ['Inbox', 'صندوق الوارد'], sales: ['Sales', 'المبيعات'], support: ['Support', 'الدعم'], calls: ['Calls', 'المكالمات'], products: ['Products', 'المنتجات'], time: ['Tasks', 'المهام'],
    website: ['Website', 'الموقع'], reputation: ['Reputation', 'السمعة'], automations: ['Automations', 'الأتمتة'], finance: ['Finance', 'المالية'], hr: ['HR', 'الموارد البشرية'], legal: ['Legal', 'القانونية'],
};
export const METRICS: readonly Option[] = [
    ['income', ['Income received', 'الدخل المحصّل']], ['won_value', ['Value of won deals', 'قيمة الصفقات المكسوبة']], ['deals_won', ['Deals won', 'صفقات مكسوبة']], ['new_contacts', ['New contacts', 'عملاء جدد']], ['orders', ['Orders', 'طلبات']],
    ['appointments', ['Appointments booked', 'مواعيد محجوزة']], ['calls', ['Calls', 'مكالمات']], ['tickets_solved', ['Tickets solved', 'تذاكر محلولة']], ['tasks_done', ['Tasks done', 'مهام منجزة']], ['posts', ['Posts published', 'منشورات نُشرت']],
];
const MONEY = ['income', 'won_value'];

/** One line of what waits: a link to its section, and its first rows on request. */
export function Waiting({ item }: { item: Row }) {
    const { tr, say, num, moment } = useWords();
    const [open, setOpen] = useState(false);
    const { data, error, reload } = useApi<Row>(open ? `/api/operations/waiting/${item.key}` : null);
    const name = ATTENTION[item.key] ? say(ATTENTION[item.key]) : item.key;
    return (
        <li>
            <div className="flex items-center rounded-xl hover:bg-carbon-50">
                <Link href={item.href} className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-body-sm">
                    <span className={cn('min-w-8 rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums', item.level === 'high' ? 'bg-error-bg text-red-800 dark:text-red-300' : 'bg-carbon-100 text-carbon-700')}>{num(item.count)}</span>
                    <span className="min-w-0 flex-1 text-carbon-900">{name}</span>
                    <ChevronRight size={16} className="shrink-0 text-carbon-400 rtl:-scale-x-100" />
                </Link>
                <Button size="sm" variant="ghost" className="me-1 px-2" aria-expanded={open} aria-label={`${tr('Show', 'عرض')}: ${name}`} onClick={() => setOpen(!open)}><ChevronDown size={16} className={cn('transition-transform', open && 'rotate-180')} /></Button>
            </div>
            {open && (data ? (
                <ul className="mx-3 mb-2 space-y-1.5 border-s-2 border-carbon-200 ps-3 text-body-sm">
                    {data.rows.map((r: Row) => <li key={r.id} className="flex flex-wrap justify-between gap-x-3"><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{r.label}</span>{r.at && <time className="text-xs text-carbon-500">{moment(r.at)}</time>}</li>)}
                    {!data.rows.length && <li className="text-carbon-500">{tr('Nothing is waiting any more.', 'لم يعد هناك ما ينتظر.')}</li>}
                </ul>
            ) : <Loading error={error} reload={reload} />)}
        </li>
    );
}

/** A score for each section, and what took points from it. */
export function Health({ rows }: { rows: Row[] }) {
    const { tr, say, num } = useWords();
    const used = rows.filter((r) => r.score !== null).sort((a, b) => a.score - b.score);
    const unused = rows.filter((r) => r.score === null);
    return (
        <Panel title={tr('Health of the sections', 'صحة الأقسام')} sub={tr('Each starts at 100 and loses points for what waits in it.', 'يبدأ كل قسم من 100 وينقص بحسب ما ينتظر فيه.')}>
            {used.length ? (
                <ul className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
                    {used.map((r) => (
                        <li key={r.section}>
                            <div className="flex items-baseline justify-between gap-3 text-body-sm"><Link href={r.href} className="font-medium underline-offset-2 hover:underline">{say(SECTIONS[r.section])}</Link><span className="font-semibold tabular-nums">{num(r.score)}</span></div>
                            <div className="mt-1.5 h-1.5 rounded-full bg-carbon-100"><div className={cn('h-1.5 rounded-full', r.score < 60 ? 'bg-error' : 'bg-carbon-800')} style={{ width: `${Math.max(r.score, 2)}%` }} /></div>
                            {r.reasons.length > 0 && <p className="mt-1.5 text-xs text-carbon-500">{r.reasons.map((x: Row) => `${say(ATTENTION[x.key])} (${num(x.count)}) ‎−${num(x.points)}`).join(' · ')}</p>}
                        </li>
                    ))}
                </ul>
            ) : <p className="text-body-sm text-carbon-500">{tr('Start using a section and its health appears here.', 'ابدأ باستخدام أي قسم لتظهر صحته هنا.')}</p>}
            {used.length > 0 && unused.length > 0 && <p className="mt-5 border-t border-carbon-100 pt-3 text-xs text-carbon-500">{tr('Not used yet:', 'لم تُستخدم بعد:')} {unused.map((r) => say(SECTIONS[r.section])).join(tr(', ', '، '))}</p>}
        </Panel>
    );
}

export function Goals() {
    const { tr, say, label, num, money } = useWords();
    const admin = useIsAdmin();
    const month = new Date().toISOString().slice(0, 7);
    const { data, error, reload } = useApi<Row>(`/api/operations/goals?month=${month}`);
    const dialogs = useDialogs();
    if (!data) return <Loading error={error} reload={reload} />;
    const show = (metric: string, n: number) => (MONEY.includes(metric) ? money(n, data.currency) : num(n));
    const set = (goal?: Row) => dialogs.form(goal ? label(METRICS, goal.metric) : tr('Set a goal', 'تحديد هدف'), {
        initial: goal ? { metric: goal.metric, target: goal.target } : { metric: 'new_contacts' },
        fields: [
            ...(goal ? [] : [{ name: 'metric', label: ['What to reach', 'المطلوب تحقيقه'] as Words, type: 'select' as const, options: METRICS, required: true }]),
            { name: 'target', label: ['Goal for this month', 'هدف هذا الشهر'] as Words, type: 'number' as const, required: true },
        ],
        save: (body: Row) => axios.put('/api/operations/goals', { month, metric: goal?.metric ?? body.metric, target: body.target }),
        onDone: reload,
    });
    const add = admin && <Button onClick={() => set()}>{tr('Set a goal', 'تحديد هدف')}</Button>;
    if (!data.goals.length) return <Empty text={tr('No goals this month. Choose a number to reach, and its progress is counted from the real work.', 'لا توجد أهداف هذا الشهر. اختر رقمًا تريد تحقيقه ويُحسب التقدم من العمل الفعلي.')} action={add || undefined} />;
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-body-sm text-carbon-600">{tr(`${num(data.passed * 100)}% of the month has passed.`, `مضى ${num(data.passed * 100)}% من الشهر.`)}</p>{add}</div>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {data.goals.map((g: Row) => {
                    const share = g.actual / g.target;
                    const state = share >= 1 ? tr('Reached', 'تحقق') : share >= data.passed ? tr('On the way', 'على المسار') : tr('Behind', 'متأخر');
                    return (
                        <li key={g.metric} className="rounded-2xl border border-carbon-200 bg-card p-5">
                            <div className="flex items-start justify-between gap-3"><h3 className="font-semibold">{label(METRICS, g.metric)}</h3><span className={cn('text-xs font-medium', share < 1 && share < data.passed ? 'text-error' : 'text-carbon-600')}>{state}</span></div>
                            <p className="mt-2 text-xl font-bold tabular-nums">{show(g.metric, g.actual)} <span className="text-body-sm font-normal text-carbon-500">{tr('of', 'من')} {show(g.metric, g.target)}</span></p>
                            <div className="relative mt-3 h-2 rounded-full bg-carbon-100" role="img" aria-label={`${num(share * 100)}%`}>
                                <div className="h-2 rounded-full bg-carbon-800" style={{ width: `${Math.min(share * 100, 100)}%` }} />
                                <span className="absolute -top-1 h-4 w-0.5 bg-carbon-400" style={{ insetInlineStart: `${data.passed * 100}%` }} aria-hidden />
                            </div>
                            {admin && (
                                <div className="mt-3 flex gap-2">
                                    <Button size="sm" variant="secondary" aria-label={`${tr('Change', 'تعديل')}: ${label(METRICS, g.metric)}`} onClick={() => set(g)}>{tr('Change', 'تعديل')}</Button>
                                    <Button size="sm" variant="ghost" aria-label={`${tr('Remove', 'إزالة')}: ${label(METRICS, g.metric)}`} onClick={() => dialogs.confirm(tr('Remove this goal?', 'إزالة هذا الهدف؟'), say(['The work itself stays as it is.', 'العمل نفسه يبقى كما هو.']), tr('Remove', 'إزالة'), () => axios.put('/api/operations/goals', { month, metric: g.metric, target: null }), reload)}>{tr('Remove', 'إزالة')}</Button>
                                </div>
                            )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

export function Week() {
    const { tr, label, num, money } = useWords();
    const { data, error, reload } = useApi<Row>('/api/operations/week');
    if (!data) return <Loading error={error} reload={reload} />;
    const show = (metric: string, n: number) => (MONEY.includes(metric) ? money(n, data.currency) : num(n));
    return (
        <Panel title={tr('The last seven days', 'آخر سبعة أيام')} sub={tr('Beside the seven days before them. The admins get the same numbers every Monday morning.', 'مقارنة بالأيام السبعة التي قبلها. تصل الأرقام نفسها إلى المديرين صباح كل اثنين.')}>
            <dl className="divide-y divide-carbon-100">
                {data.metrics.map((m: Row) => {
                    const change = m.now - m.before;
                    return (
                        <div key={m.metric} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-body-sm">
                            <dt className="text-carbon-700">{label(METRICS, m.metric)}</dt>
                            <dd className="flex items-baseline gap-3 tabular-nums"><b>{show(m.metric, m.now)}</b><span className="text-xs text-carbon-500">{change === 0 ? tr('same as before', 'كما كان') : change > 0 ? tr(`${show(m.metric, change)} more`, `أكثر بـ ${show(m.metric, change)}`) : tr(`${show(m.metric, -change)} less`, `أقل بـ ${show(m.metric, -change)}`)}</span></dd>
                        </div>
                    );
                })}
            </dl>
        </Panel>
    );
}
