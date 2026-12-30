import type { Option } from '@/modules/kit';

/** The sections a plan can include, as the API names them. */
export const SECTIONS: readonly Option[] = [
    ['onboarding', ['Onboarding and prompts', 'الإعداد والتعليمات']], ['operations-hub', ['Operations Hub', 'مركز العمليات']], ['integrations', ['Integrations', 'التكاملات']], ['support', ['Customer Support', 'دعم العملاء']],
    ['finance', ['Finance', 'المالية']], ['sales', ['Sales CRM', 'المبيعات']], ['collections', ['Collections', 'التحصيل']], ['marketing', ['Marketing', 'التسويق']], ['warehouse', ['Warehouse', 'المستودع']], ['products', ['Products and services', 'المنتجات والخدمات']],
    ['reputation', ['Reputation', 'السمعة']], ['google-scoring', ['Google Scoring', 'تقييم جوجل']], ['hr', ['HR', 'الموارد البشرية']], ['time', ['Time management', 'إدارة الوقت']], ['legal', ['Legal Advisor', 'المستشار القانوني']],
    ['automations', ['Automations', 'الأتمتة']], ['usage', ['Usage and costs', 'الاستهلاك والتكاليف']], ['call-center', ['AI Call Center', 'مركز الاتصال']], ['business-intel', ['Command Center', 'مركز القيادة']], ['evaluation', ['Evaluation', 'التقييم']], ['agent', ['AI Agent', 'الوكيل الذكي']], ['website', ['Website', 'الموقع']],
];
export const METERS: readonly Option[] = [
    ['omnichannel', ['Contacts who wrote', 'جهات اتصال راسلتنا']], ['operations-hub', ['Meetings recorded', 'اجتماعات مسجلة']], ['marketing', ['AI images', 'صور بالذكاء الاصطناعي']], ['support', ['Support tickets', 'تذاكر الدعم']], ['operations-hub-chunks', ['Text read by the hub', 'نصوص قرأها المركز']],
];

const OF_URL: [RegExp, string][] = [
    [/^\/sales(\/|$)/, 'sales'], [/^\/products(\/|$)/, 'products'], [/^\/warehouse(\/|$)/, 'warehouse'], [/^\/finance(\/|$)/, 'finance'], [/^\/support(\/|$)/, 'support'], [/^\/call-center(\/|$)/, 'call-center'], [/^\/hr(\/|$)/, 'hr'], [/^\/time(\/|$)/, 'time'], [/^\/legal-advisor(\/|$)/, 'legal'],
    [/^\/website(\/|$)/, 'website'], [/^\/reputation-intelligence(\/|$)/, 'reputation'], [/^\/google-scoring(\/|$)/, 'google-scoring'], [/^\/(operations-hub|inbox)(\/|$)/, 'operations-hub'], [/^\/smart-automations(\/|$)/, 'automations'], [/^\/ai-agent(\/|$)/, 'agent'], [/^\/command-center(\/|$)/, 'business-intel'],
    [/^\/(marketing|strategy|(ads|tiktok-ads|linkedin-ads|twitter-ads|google-ads)-manager)(\/|$)/, 'marketing'],
];
export const sectionOfUrl = (url: string): string | null => OF_URL.find(([pattern]) => pattern.test(url.split(/[?#]/)[0]))?.[1] ?? null;
