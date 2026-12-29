'use client';

import axios from 'axios';
import { Activity, CheckCircle2, ChevronRight, Send, Server, Workflow } from 'lucide-react';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Form, Loading, Option, Row, Section, useApi, useRun, useWords, Words } from './kit';
import { ENTITIES, useSettings } from './shared';

const ATTENTION: Record<string, Words> = {
    posts_failed: ['Posts that failed to publish', 'منشورات فشل نشرها'], channels_expired: ['Channels to reconnect', 'قنوات تحتاج إلى إعادة ربط'], automations_failed: ['Automations that failed this week', 'عمليات أتمتة فشلت هذا الأسبوع'],
    tickets_late: ['Tickets waiting too long for a reply', 'تذاكر تأخر الرد عليها'], tasks_late: ['Late tasks', 'مهام متأخرة'], messages_unread: ['Unread conversations', 'محادثات غير مقروءة'], stock_low: ['Products low in stock', 'منتجات مخزونها منخفض'],
    invoices_late: ['Overdue invoices', 'فواتير متأخرة السداد'], contracts_ending: ['Contracts ending within 30 days', 'عقود تنتهي خلال 30 يومًا'], leaves_waiting: ['Leave requests to decide', 'طلبات إجازة بانتظار القرار'], appointments_soon: ['Appointments in the next 24 hours', 'مواعيد خلال 24 ساعة'], sites_down: ['Websites that do not open', 'مواقع لا تفتح'], obligations_due: ['Obligations due within 7 days', 'التزامات خلال 7 أيام'], papers_ending: ['Staff papers ended or ending soon', 'وثائق موظفين انتهت أو قاربت'], budgets_over: ['Budgets passed this month', 'ميزانيات تم تجاوزها هذا الشهر'], purchases_late: ['Purchases that are late to arrive', 'مشتريات تأخر وصولها'], follow_ups: ['Customers to contact today', 'عملاء موعد متابعتهم حل'],
    reputation_crisis: ['Sharp rise in negative feedback', 'ارتفاع حاد في الآراء السلبية'],
};
const ACTIONS: readonly Option[] = [
    ['created', ['Added', 'إضافة']], ['updated', ['Changed', 'تعديل']], ['deleted', ['Deleted', 'حذف']], ['stock_moved', ['Moved stock of', 'حركة مخزون']], ['order_confirm', ['Confirmed', 'تأكيد']], ['order_fulfill', ['Delivered', 'تسليم']], ['order_cancel', ['Cancelled', 'إلغاء']],
    ['invoice_sent', ['Sent', 'إرسال']], ['invoice_paid', ['Marked as paid', 'تسجيل دفع']], ['invoice_void', ['Voided', 'إلغاء']], ['bank_matched', ['Matched', 'مطابقة']], ['leave_approved', ['Approved', 'اعتماد']], ['leave_rejected', ['Rejected', 'رفض']], ['payroll_posted', ['Added salaries to', 'تسجيل رواتب في']],
    ['noted', ['Wrote a note in', 'ملاحظة في']], ['replied', ['Replied to', 'رد على']], ['turned_on', ['Turned on', 'تشغيل']], ['turned_off', ['Turned off', 'إيقاف']], ['merged', ['Merged duplicates into', 'دمج المكررين في']], ['document_sent', ['Sent to be signed', 'إرسال للتوقيع']], ['document_signed', ['A customer signed', 'العميل وقّع']], ['quote_sent', ['Sent', 'إرسال']], ['quote_accepted', ['A customer accepted', 'العميل قبل']], ['quote_declined', ['A customer declined', 'العميل رفض']],
    ['payment_added', ['Added a payment to', 'دفعة على']], ['payment_removed', ['Removed a payment from', 'حذف دفعة من']], ['purchase_ordered', ['Ordered', 'طلب']], ['purchase_received', ['Received', 'استلام']], ['purchase_closed', ['Closed', 'إغلاق']], ['stock_counted', ['Counted', 'جرد']],
];

function Today() {
    const { tr, say, label, moment, num } = useWords();
    const { data, error, reload } = useApi<Row>('/api/operations');
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <KpiCard accent={data.worker_online ? 'neutral' : 'error'} icon={Server} label={tr('Background service', 'خدمة الخلفية')} value={<span className="text-2xl">{data.worker_online ? tr('Running', 'تعمل') : tr('Stopped', 'متوقفة')}</span>} hint={tr('Publishes posts and runs automations', 'تنشر المنشورات وتشغّل الأتمتة')} />
                <KpiCard accent="neutral" icon={Workflow} label={tr('Active automations', 'أتمتة مفعّلة')} value={data.automations_active} href="/smart-automations" />
                <KpiCard accent="neutral" icon={CheckCircle2} label={tr('Runs this week', 'عمليات هذا الأسبوع')} value={data.runs_week.done ?? 0} hint={data.runs_week.failed ? tr(`${data.runs_week.failed} failed`, `${data.runs_week.failed} فشلت`) : undefined} />
                <KpiCard accent="neutral" icon={Send} label={tr('Posts in the queue', 'منشورات مجدولة')} value={data.posts_queued} href="/calendar" />
            </div>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <Panel title={tr('Needs attention', 'يحتاج انتباهك')} bodyClassName="p-2">
                    {!data.attention.length ? <p className="flex items-center gap-2 p-3 text-body-sm text-carbon-600"><CheckCircle2 size={18} className="text-success" />{tr('Nothing is waiting for you.', 'لا يوجد ما ينتظرك.')}</p> : (
                        <ul>
                            {data.attention.map((a: Row) => (
                                <li key={a.key}><Link href={a.href} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-body-sm hover:bg-carbon-50"><span className={cn('min-w-8 rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums', a.level === 'high' ? 'bg-error-bg text-red-800 dark:text-red-300' : 'bg-carbon-100 text-carbon-700')}>{num(a.count)}</span><span className="min-w-0 flex-1 text-carbon-900">{ATTENTION[a.key] ? say(ATTENTION[a.key]) : a.key}</span><ChevronRight size={16} className="shrink-0 text-carbon-400 rtl:-scale-x-100" /></Link></li>
                            ))}
                        </ul>
                    )}
                </Panel>
                <Panel title={tr('What happened', 'آخر ما حدث')} action={<Activity size={18} className="shrink-0 text-carbon-400" />}>
                    {!data.activity.length ? <p className="text-body-sm text-carbon-500">{tr('Work in the business sections is recorded here.', 'يُسجَّل هنا العمل في أقسام النشاط.')}</p> : (
                        <ol className="max-h-[480px] space-y-3 overflow-y-auto text-body-sm">
                            {data.activity.map((a: Row) => <li key={a.id}><p dir="auto" className="[overflow-wrap:anywhere]">{label(ACTIONS, a.action)} {ENTITIES[a.entity] ? say(ENTITIES[a.entity]) : a.entity}{a.label && <b> {a.label}</b>}</p><p className="text-xs text-carbon-500">{a.user_name ?? tr('Automatic', 'تلقائي')} · {moment(a.created_at)}</p></li>)}
                        </ol>
                    )}
                </Panel>
            </div>
        </div>
    );
}

function Settings() {
    const { tr } = useWords();
    const { settings, reload } = useSettings();
    const { notice } = useRun();
    if (!settings) return <Loading />;
    const zones = Intl.supportedValuesOf('timeZone');
    const list = (zones.includes(settings.timezone) ? zones : [settings.timezone, ...zones]).map((z: string) => [z, [z, z]] as const);
    return (
        <Panel className="max-w-2xl" title={tr('Business details', 'بيانات النشاط')} sub={tr('Used by invoices, reminders, automations, calls and everything the AI writes for you.', 'تستخدمها الفواتير والتذكيرات والأتمتة والمكالمات وكل ما يكتبه الذكاء الاصطناعي لك.')}>
            <Form
                keepEmpty initial={settings}
                fields={[
                    { name: 'about', label: ['About the business', 'عن النشاط'], type: 'textarea', rows: 5, hint: ['What you sell, to whom, where, opening hours, delivery.', 'ماذا تبيع ولمن وأين، والمواعيد والتوصيل.'] },
                    { name: 'currency', label: ['Currency', 'العملة'], required: true, half: true, hint: ['Three letters: USD, EGP, AED, SAR.', 'ثلاثة أحرف: USD أو EGP أو AED أو SAR.'] },
                    { name: 'tax_rate', label: ['Tax %', 'الضريبة %'], type: 'number', required: true, half: true },
                    { name: 'country', label: ['Country', 'الدولة'], half: true },
                    { name: 'timezone', label: ['Time zone', 'المنطقة الزمنية'], type: 'select', options: list, half: true },
                ]}
                save={(body) => axios.put('/api/business-settings', { ...body, currency: String(body.currency).trim().toUpperCase() })}
                onDone={() => { notice(tr('Saved.', 'تم الحفظ.')); reload(); }}
            />
        </Panel>
    );
}

export default function Operations() {
    return (
        <Section module="operations-hub" tabs={[{ key: 'today', label: ['Today', 'اليوم'] }, { key: 'settings', label: ['Business details', 'بيانات النشاط'], admin: true }]}>
            {(tab) => (tab === 'settings' ? <Settings /> : <Today />)}
        </Section>
    );
}
