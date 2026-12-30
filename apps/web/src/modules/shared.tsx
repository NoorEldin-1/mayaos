'use client';

import type { Field, Option, Row, Tone, Words } from './kit';
import { isoToday, useApi } from './kit';

export function useSettings() {
    const { data, reload } = useApi<Row>('/api/business-settings');
    return { settings: data, currency: (data?.currency as string | undefined) ?? 'USD', reload };
}

export const PRIORITY: readonly Option[] = [
    ['normal', ['Normal', 'عادية']], ['low', ['Low', 'منخفضة']], ['high', ['High', 'مرتفعة']], ['urgent', ['Urgent', 'عاجلة']],
];

export const TICKET_STATUS: readonly Option[] = [
    ['open', ['Open', 'مفتوحة']], ['in_progress', ['In progress', 'قيد العمل']], ['pending', ['Waiting for customer', 'بانتظار العميل']], ['escalated', ['Escalated', 'مصعّدة']], ['solved', ['Solved', 'محلولة']], ['ai_solved', ['Solved by the AI', 'حلها الذكاء الاصطناعي']], ['closed', ['Closed', 'مغلقة']],
];
export const SOURCES: readonly Option[] = [
    ['facebook', ['Facebook', 'فيسبوك']], ['manual', ['Added by hand', 'إضافة يدوية']], ['website', ['Website', 'الموقع']], ['call', ['Call', 'مكالمة']], ['whatsapp', ['WhatsApp', 'واتساب']],
    ['messenger', ['Messenger', 'ماسنجر']], ['instagram_dm', ['Instagram', 'إنستجرام']], ['instagram', ['Instagram', 'إنستجرام']], ['telegram', ['Telegram', 'تيليجرام']], ['sms', ['SMS', 'رسالة نصية']], ['email', ['Email', 'البريد']], ['x', ['X', 'إكس']], ['tiktok', ['TikTok', 'تيك توك']], ['web', ['Website chat', 'دردشة الموقع']], ['referral', ['Referral', 'توصية']], ['import', ['Imported file', 'ملف مستورد']], ['automation', ['Automation', 'أتمتة']], ['other', ['Other', 'أخرى']],
];

/** How a post did against what its account usually gets. */
export const CLASSES: readonly Option[] = [['leading', ['Leading', 'متصدر']], ['promising', ['Promising', 'واعد']], ['bubble', ['Seen, not felt', 'وصول بلا تفاعل']], ['low', ['Low', 'منخفض']]];
export const CLASS_TONE: Record<string, Tone> = { leading: 'good', promising: 'info', bubble: 'warn', low: 'neutral' };

export const CONTACT_STATUS: readonly Option[] = [['lead', ['Lead', 'عميل محتمل']], ['customer', ['Customer', 'عميل']], ['inactive', ['Inactive', 'غير نشط']]];

export const STAGES: readonly Option[] = [
    ['new', ['New', 'جديدة']], ['qualified', ['Qualified', 'مؤهلة']], ['proposal', ['Proposal', 'عرض سعر']], ['negotiation', ['Negotiation', 'تفاوض']], ['won', ['Won', 'مكسوبة']], ['lost', ['Lost', 'خاسرة']],
];
export const isClosed = (deal: Row): boolean => deal.stage === 'won' || deal.stage === 'lost';
/** The usual chance of each stage, until the AI gives a deal one of its own. */
const CHANCE: Record<string, number> = { new: 0.15, qualified: 0.4, proposal: 0.6, negotiation: 0.7, won: 1, lost: 0 };
export const chanceOf = (deal: Row): number => Number(deal.probability ?? CHANCE[deal.stage] ?? 0);

export const LEAD_STATUS: readonly Option[] = [
    ['new', ['New', 'جديد']], ['contacted', ['Contacted', 'تم التواصل']], ['qualified', ['Qualified', 'مؤهل']], ['proposal_sent', ['Proposal sent', 'أُرسل له عرض']],
    ['negotiation', ['Negotiation', 'تفاوض']], ['won', ['Won', 'تم البيع']], ['converted', ['Converted to a deal', 'تحوّل إلى صفقة']], ['lost', ['Lost', 'لم يتم']],
];
export const HEAT: readonly Option[] = [['hot', ['Hot', 'ساخن']], ['warm', ['Warm', 'دافئ']], ['cold', ['Cold', 'بارد']]];
/** Days from today to a date, or null without one. */
export const isoDays = (date: string | null | undefined): number | null => (date ? Math.round((Date.parse(String(date).slice(0, 10)) - Date.parse(isoToday())) / 86_400_000) : null);
export const leadCode = (n: number): string => `LEAD-${String(n).padStart(6, '0')}`;

export const CHANNELS: readonly Option[] = [
    ['', ['Any', 'أي وسيلة']], ['whatsapp', ['WhatsApp', 'واتساب']], ['phone', ['Phone', 'الهاتف']], ['email', ['Email', 'البريد']], ['messenger', ['Messenger', 'ماسنجر']], ['instagram_dm', ['Instagram', 'إنستجرام']],
];

export const CONTACT_FIELDS: Field[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true, half: true },
    { name: 'company', label: ['Company', 'الشركة'], half: true },
    { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true },
    { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true },
    { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: CONTACT_STATUS, half: true },
    { name: 'source', label: ['Source', 'المصدر'], type: 'select', options: SOURCES, half: true },
    { name: 'preferred_channel', label: ['Prefers to be reached by', 'وسيلة التواصل المفضلة'], type: 'select', options: CHANNELS },
    { name: 'follow_up_on', label: ['Follow up on', 'موعد المتابعة'], type: 'date', hint: ['They appear in Follow-up on that day.', 'يظهر في تبويب المتابعة في ذلك اليوم.'] },
    { name: 'campaign_id', label: ['Came through campaign', 'جاء من حملة'], type: 'ref', from: 'campaigns' },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea' },
];

/** Names of the sections, for the activity log. */
export const ENTITIES: Record<string, Words> = {
    reputation: ['the reputation section', 'قسم السمعة'], 'google-scoring': ['Google scoring', 'تقييم جوجل'], integrations: ['the connected apps', 'التطبيقات المربوطة'], team: ['', ''], 'operations-hub': ['', ''], support: ['', ''], marketing: ['marketing', 'التسويق'], hr: ['', ''], time: ['', ''],
    leads: ['lead', 'عميل محتمل'], proposals: ['proposal', 'عرض'], contacts: ['contact', 'عميل'], deals: ['deal', 'صفقة'], activities: ['activity', 'متابعة'], tasks: ['task', 'مهمة'], shifts: ['shift', 'وردية'],
    employees: ['employee', 'موظف'], leaves: ['leave', 'إجازة'], jobs: ['job', 'وظيفة'], referrals: ['company', 'شركة'], candidates: ['candidate', 'مرشح'], products: ['product', 'منتج'],
    warehouses: ['warehouse', 'مستودع'], warehouse: ['warehouse', 'المستودع'], orders: ['order', 'طلب'], invoices: ['invoice', 'فاتورة'], expenses: ['expense', 'مصروف'], finance: ['invoice', 'فاتورة'], collections: ['late invoice', 'فاتورة متأخرة'], tax_rates: ['tax of a place', 'ضريبة منطقة'], bank: ['bank line', 'حركة بنكية'],
    documents: ['document', 'مستند'], tickets: ['ticket', 'تذكرة'], articles: ['article', 'مقال'], calls: ['call', 'مكالمة'], reviews: ['review', 'رأي'],
    sites: ['site', 'موقع'], site_domains: ['domain', 'دومين'], pages: ['page', 'صفحة'], automations: ['automation', 'أتمتة'], quotes: ['quote', 'عرض سعر'], recurring: ['repeating item', 'بند متكرر'], budgets: ['budget', 'ميزانية'], suppliers: ['supplier', 'مورد'], purchases: ['purchase', 'أمر شراء'], projects: ['project', 'مشروع'], comments: ['comment', 'تعليق'], papers: ['paper', 'وثيقة'], appraisals: ['review', 'تقييم'], appointments: ['appointment', 'موعد'], competitors: ['competitor', 'منافس'], macros: ['ready reply', 'رد جاهز'], templates: ['template', 'نموذج'], campaigns: ['campaign', 'حملة'], emails: ['email', 'رسالة بريدية'], optouts: ['unsubscribed address', 'بريد ألغى الاشتراك'], reports: ['report', 'تقرير'], obligations: ['date', 'موعد'],
};
