'use client';

/** Rows of the records as things of a scene: one place says what is written on each of them. */
import type { Item } from '@components/Scene';
import { Option, Row, Tone, useWords } from '@/modules/kit';
import { HEAT, isClosed, isoDays, LEAD_STATUS, PRIORITY, STAGES, TICKET_STATUS, chanceOf } from '@/modules/shared';

const EMPLOYEE: readonly Option[] = [['active', ['Active', 'نشط']], ['on_leave', ['On leave', 'في إجازة']], ['remote', ['Works remotely', 'يعمل عن بُعد']], ['left', ['Left', 'ترك العمل']]];
const DOCUMENT: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['active', ['Active', 'سارٍ']], ['ended', ['Ended', 'منتهٍ']]];
const TASK: readonly Option[] = [['todo', ['To do', 'لم تبدأ']], ['doing', ['In progress', 'قيد التنفيذ']], ['done', ['Done', 'منتهية']], ['cancelled', ['Cancelled', 'ملغاة']]];
const INVOICE: readonly Option[] = [['draft', ['Draft', 'مسودة']], ['sent', ['Sent', 'مرسلة']], ['paid', ['Paid', 'مدفوعة']], ['void', ['Void', 'ملغاة']]];
const MOOD: readonly Option[] = [['positive', ['Positive', 'إيجابي']], ['neutral', ['Neutral', 'محايد']], ['negative', ['Negative', 'سلبي']]];
const TICKET_TONE: Record<string, Tone> = { open: 'warn', in_progress: 'info', pending: 'info', escalated: 'bad', solved: 'good', ai_solved: 'good', closed: 'neutral' };
const PEOPLE_TONE: Record<string, Tone> = { active: 'good', on_leave: 'warn', remote: 'info', left: 'neutral' };

const HOUR = 3_600_000;
/** What is left of a stretch of time, in the largest unit that fits. */
export function useLeft() {
    const { tr, num } = useWords();
    const long = (ms: number) => { const h = Math.abs(ms) / HOUR; return h < 1 ? tr(`${num(Math.max(1, h * 60))} min`, `${num(Math.max(1, h * 60))} د`) : h < 48 ? tr(`${num(h)} h`, `${num(h)} س`) : tr(`${num(h / 24)} days`, `${num(h / 24)} يوم`); };
    return {
        long,
        /** To a moment: how long until it, or how long since it. */
        until: (at: string) => { const ms = Date.parse(at) - Date.now(); return ms >= 0 ? tr(`in ${long(ms)}`, `بعد ${long(ms)}`) : tr(`${long(ms)} late`, `متأخر ${long(ms)}`); },
        /** To a calendar day. */
        days: (date: string) => { const d = isoDays(date)!; return d === 0 ? tr('today', 'اليوم') : d > 0 ? tr(`in ${num(d)} days`, `بعد ${num(d)} يوم`) : tr(`${num(-d)} days late`, `متأخر ${num(-d)} يوم`); },
    };
}

export function useItems(currency = 'USD') {
    const { tr, label, num, money, day, moment, clock } = useWords();
    const left = useLeft();
    const late = (date: string | null | undefined) => (isoDays(date) ?? 0) < 0;
    const of = {
        deals: (r: Row): Item => ({
            id: r.id, title: r.title, value: money(Number(r.value), currency), status: label(STAGES, r.stage), when: r.expected_close && !isClosed(r) ? left.days(r.expected_close) : undefined,
            tone: r.stage === 'won' ? 'good' : r.stage === 'lost' ? 'neutral' : late(r.expected_close) ? 'bad' : r.stage === 'negotiation' ? 'warn' : 'neutral', note: r.notes,
            facts: [[tr('Chance', 'الاحتمال'), `${num(chanceOf(r) * 100)}%`], [tr('Expected to close', 'الإغلاق المتوقع'), r.expected_close && day(r.expected_close)], [tr('Budget', 'الميزانية'), r.budget && money(Number(r.budget), currency)], [tr('Last change', 'آخر تعديل'), moment(r.updated_at)]],
        }),
        contacts: (r: Row): Item => ({
            id: r.id, title: r.name, value: Number(r.total_spend) ? money(Number(r.total_spend), currency) : undefined, status: r.lead_status && r.status === 'lead' ? label(LEAD_STATUS, r.lead_status) : undefined, owner: r.company ?? undefined,
            tone: r.classification === 'hot' ? 'warn' : 'neutral', when: r.follow_up_on ? left.days(r.follow_up_on) : undefined, note: r.notes,
            facts: [[tr('Phone', 'الهاتف'), r.phone && <bdi dir="ltr">{r.phone}</bdi>], [tr('Email', 'البريد'), r.email], [tr('Heat', 'الاهتمام'), r.classification && label(HEAT, r.classification)], [tr('Score', 'الدرجة'), r.score !== null && r.score !== undefined ? `${num(r.score)}/100` : null]],
        }),
        tickets: (r: Row): Item => {
            const open = !['solved', 'ai_solved', 'closed'].includes(r.status);
            const due = open && (r.first_reply_at ? r.resolution_due_at : r.due_at);
            const over = Boolean(due && Date.parse(due) < Date.now());
            return {
                id: r.id, title: r.subject, value: `#${r.number}`, status: over ? tr('Late', 'متأخرة') : label(TICKET_STATUS, r.status), tone: over ? 'bad' : TICKET_TONE[r.status], owner: r.contact_name ?? undefined, when: due ? left.until(due) : undefined, note: r.summary,
                facts: [[tr('Status', 'الحالة'), label(TICKET_STATUS, r.status)], [tr('Priority', 'الأولوية'), label(PRIORITY, r.priority)], [r.first_reply_at ? tr('Solve before', 'الحل قبل') : tr('Reply before', 'الرد قبل'), due && moment(due)], [tr('Opened', 'فُتحت'), moment(r.created_at)]],
            };
        },
        tasks: (r: Row): Item => {
            const open = r.status === 'todo' || r.status === 'doing';
            const over = open && r.due_at && Date.parse(r.due_at) < Date.now();
            return { id: r.id, title: r.title, status: over ? tr('Late', 'متأخرة') : label(TASK, r.status), tone: over ? 'bad' : r.status === 'done' ? 'good' : r.status === 'doing' ? 'info' : 'neutral', when: open && r.due_at ? left.until(r.due_at) : undefined, note: r.notes, facts: [[tr('Status', 'الحالة'), label(TASK, r.status)], [tr('Priority', 'الأولوية'), label(PRIORITY, r.priority)], [tr('Due', 'الموعد'), r.due_at && moment(r.due_at)]] };
        },
        employees: (r: Row): Item => ({ id: r.id, title: r.name, status: label(EMPLOYEE, r.status), tone: PEOPLE_TONE[r.status], owner: r.job_title ?? undefined, facts: [[tr('Department', 'القسم'), r.department], [tr('Email', 'البريد'), r.email], [tr('Phone', 'الهاتف'), r.phone && <bdi dir="ltr">{r.phone}</bdi>], [tr('Started', 'بدأ في'), r.start_date && day(r.start_date)]] }),
        invoices: (r: Row): Item => {
            const over = r.status === 'sent' && late(r.due_on);
            const rest = Number(r.total) - Number(r.paid_amount ?? 0) - Number(r.credited ?? 0);
            return {
                id: r.id, title: r.customer_name, value: money(Number(r.total), r.currency), status: over ? tr('Late', 'متأخرة') : label(INVOICE, r.status), tone: over ? 'bad' : r.status === 'paid' ? 'good' : r.status === 'sent' ? 'warn' : 'neutral', owner: `#${r.number}`, when: r.status === 'sent' ? left.days(r.due_on) : undefined,
                facts: [[tr('Issued', 'الإصدار'), day(r.issued_on)], [tr('Due', 'الاستحقاق'), day(r.due_on)], [tr('Left to pay', 'المتبقي'), r.status === 'sent' ? money(rest, r.currency) : null], [tr('Paid on', 'تاريخ الدفع'), r.paid_on && day(r.paid_on)]],
            };
        },
        documents: (r: Row): Item => {
            const d = r.status === 'active' ? isoDays(r.ends_on) : null;
            const soon = d !== null && d >= 0 && d <= 30;
            return { id: r.id, title: r.title, value: r.value ? money(Number(r.value), currency) : undefined, status: soon ? tr('Ends soon', 'ينتهي قريبًا') : label(DOCUMENT, r.status), tone: soon ? 'warn' : d !== null && d < 0 ? 'bad' : r.status === 'active' ? 'good' : 'neutral', owner: r.party ?? undefined, when: d !== null ? left.days(r.ends_on) : undefined, facts: [[tr('Starts', 'يبدأ'), r.starts_on && day(r.starts_on)], [tr('Ends', 'ينتهي'), r.ends_on && day(r.ends_on)], [tr('Signed', 'التوقيع'), r.signed_at ? moment(r.signed_at) : r.slug ? tr('Waiting', 'بانتظار التوقيع') : null]] };
        },
        calls: (r: Row): Item => ({ id: r.id, title: r.caller_name || r.phone || tr('Unknown', 'غير معروف'), value: r.duration_seconds ? `${Math.floor(r.duration_seconds / 60)}:${String(r.duration_seconds % 60).padStart(2, '0')}` : undefined, status: r.status === 'active' ? tr('On the line', 'جارية') : r.outcome === 'missed' ? tr('Missed', 'فائتة') : tr('Ended', 'انتهت'), tone: r.status === 'active' ? 'warn' : r.outcome === 'missed' ? 'bad' : 'neutral', when: clock(r.started_at ?? r.created_at), note: r.summary }),
        reviews: (r: Row): Item => ({ id: r.id, title: r.author || tr('Without a name', 'بلا اسم'), value: r.rating ? `${r.rating}/5` : undefined, status: r.replied ? tr('Answered', 'تم الرد') : label(MOOD, r.sentiment ?? 'neutral'), tone: r.sentiment === 'negative' && !r.replied ? 'bad' : r.sentiment === 'positive' ? 'good' : 'neutral', when: day(r.posted_at), note: r.content, facts: [[tr('Mood', 'الشعور'), r.sentiment && label(MOOD, r.sentiment)], [tr('About', 'الموضوع'), r.topic]] }),
        products: (r: Row): Item => ({ id: r.id, title: r.name, value: money(Number(r.price), currency), status: r.active ? tr('On sale', 'معروض') : tr('Hidden', 'مخفي'), tone: r.active ? 'good' : 'neutral', image: r.image_url, owner: r.sku ?? undefined, note: r.description, facts: [[tr('Sold', 'المباع'), num(r.sold ?? 0)], [tr('Cost', 'التكلفة'), r.cost && money(Number(r.cost), currency)]] }),
        posts: (r: Row): Item => ({ id: r.id, title: r.content || tr('Post without text', 'منشور بلا نص'), status: tr('Scheduled', 'مجدول'), tone: 'info', owner: r.integration?.name, when: moment(r.published_at) }),
        conversations: (r: Row): Item => ({ id: r.id, title: r.contact_name, value: r.unread_count ? tr(`${num(r.unread_count)} new`, `${num(r.unread_count)} جديدة`) : undefined, status: r.unread_count ? tr('Not read', 'غير مقروءة') : r.status === 'resolved' ? tr('Closed', 'مغلقة') : tr('Open', 'مفتوحة'), tone: r.unread_count ? 'warn' : 'neutral', when: r.last_message_at ? moment(r.last_message_at) : undefined, note: r.last_message_preview }),
        automations: (r: Row): Item => ({ id: r.id, title: r.name, value: r.runs ? tr(`${num(r.runs)} runs`, `${num(r.runs)} تشغيل`) : undefined, status: r.active ? tr('On', 'مفعّلة') : tr('Off', 'متوقفة'), tone: r.consecutive_failures ? 'bad' : r.active ? 'good' : 'neutral', when: r.last_run_at ? moment(r.last_run_at) : undefined, note: r.description }),
        warehouses: (r: Row): Item => ({ id: r.id, title: r.name, status: r.status === 'active' ? tr('In use', 'مستخدم') : undefined, tone: 'neutral', owner: r.location ?? undefined }),
    };
    return of;
}
export type Kind = keyof ReturnType<typeof useItems>;
