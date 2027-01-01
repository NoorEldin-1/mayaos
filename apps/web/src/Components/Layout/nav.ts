import type React from 'react';
import {
    Activity, AudioLines, BarChart3, BookOpen, Bot, Briefcase, CalendarDays, Clock, Compass, CreditCard, DollarSign, FileText, Gauge, Gavel,
    Headset, Image as ImageIcon, LayoutDashboard, Megaphone, MessageSquare, Mic, Monitor, Package,
    Plug, Search, Settings, Shield, ShieldCheck, Target, UserCircle, Users, Warehouse, Workflow, type LucideIcon,
} from 'lucide-react';
import { MetaIcon, TikTokIcon, LinkedInIcon, XIcon, GoogleIcon } from './brandIcons';

export interface NavItem {
    /** Translation key for the label. */
    labelKey: string;
    href:     string;
    icon:     LucideIcon | ((props: { size?: number; className?: string }) => React.ReactElement);
}

export interface NavSection {
    /** Translation key for the section heading (omitted = no heading). */
    titleKey?: string;
    items:     NavItem[];
}

/** Every page that works today. */
export const PRIMARY_NAV: NavSection[] = [
    {
        items: [
            { labelKey: 'shell.dashboard', href: '/dashboard',  icon: LayoutDashboard },
            { labelKey: 'module.command-center', href: '/command-center', icon: Compass },
            { labelKey: 'app.calendar',    href: '/calendar',   icon: CalendarDays },
            { labelKey: 'app.inbox',       href: '/inbox',      icon: MessageSquare },
            { labelKey: 'app.marketing',   href: '/marketing',  icon: Megaphone },
            { labelKey: 'app.strategy',    href: '/strategy',   icon: Target },
            { labelKey: 'app.analytics',   href: '/analytics',  icon: BarChart3 },
            { labelKey: 'app.media',       href: '/media',      icon: ImageIcon },
        ],
    },
    {
        titleKey: 'shell.section.ads',
        items: [
            { labelKey: 'app.adsManager',         href: '/ads-manager',          icon: MetaIcon },
            { labelKey: 'app.tiktokAdsManager',   href: '/tiktok-ads-manager',   icon: TikTokIcon },
            { labelKey: 'app.linkedinAdsManager', href: '/linkedin-ads-manager', icon: LinkedInIcon },
            { labelKey: 'app.twitterAdsManager',  href: '/twitter-ads-manager',  icon: XIcon },
            { labelKey: 'app.googleAdsManager',   href: '/google-ads-manager',   icon: GoogleIcon },
        ],
    },
    {
        titleKey: 'shell.section.business',
        items: [
            { labelKey: 'module.sales',                    href: '/sales',                    icon: Briefcase },
            { labelKey: 'module.products',                 href: '/products',                 icon: Package },
            { labelKey: 'module.warehouse',                href: '/warehouse',                icon: Warehouse },
            { labelKey: 'module.finance',                  href: '/finance',                  icon: DollarSign },
            { labelKey: 'module.support',                  href: '/support',                  icon: Headset },
            { labelKey: 'module.call-center',              href: '/call-center',              icon: Mic },
        ],
    },
    {
        titleKey: 'shell.section.people',
        items: [
            { labelKey: 'module.hr',                       href: '/hr',                       icon: Users },
            { labelKey: 'module.time',                     href: '/time',                     icon: Clock },
            { labelKey: 'module.legal-advisor',            href: '/legal-advisor',            icon: Gavel },
        ],
    },
    {
        titleKey: 'shell.section.growth',
        items: [
            { labelKey: 'module.website',                  href: '/website',                  icon: Monitor },
            { labelKey: 'module.reputation-intelligence',  href: '/reputation-intelligence',  icon: ShieldCheck },
            { labelKey: 'module.google-scoring',           href: '/google-scoring',           icon: Search },
        ],
    },
    {
        titleKey: 'shell.section.system',
        items: [
            { labelKey: 'module.operations-hub',           href: '/operations-hub',           icon: Activity },
            { labelKey: 'module.smart-automations',        href: '/smart-automations',        icon: Workflow },
            { labelKey: 'module.ai-agent',                 href: '/ai-agent',                 icon: Bot },
            { labelKey: 'module.brand-voice',              href: '/brand-voice',              icon: AudioLines },
            { labelKey: 'module.knowledge-base',           href: '/knowledge-base',           icon: BookOpen },
            { labelKey: 'module.usage',                    href: '/usage',                    icon: Gauge },
        ],
    },
];

/** Bottom of the sidebar: integrations + account pages. */
export const SECONDARY_NAV: NavItem[] = [
    { labelKey: 'app.integrations', href: '/integrations', icon: Plug },
    { labelKey: 'app.profile',      href: '/profile',      icon: UserCircle },
    { labelKey: 'app.billing',      href: '/billing',      icon: CreditCard },
    { labelKey: 'app.settings',     href: '/settings',     icon: Settings },
];

export const ADMIN_NAV_ITEM: NavItem = { labelKey: 'shell.admin', href: '/admin', icon: Shield };
export const DOCS_NAV_ITEM: NavItem = { labelKey: 'shell.documentation', href: '/docs', icon: FileText };

/** The tabs of each section, to find them by name: its part of the address, its name, and who sees it. */
export const TABS: Record<string, readonly (readonly [hash: string, name: readonly [en: string, ar: string], only?: 'admin' | 'manager'])[]> = {
    '/sales': [['pipeline', ['Pipeline', 'الصفقات']], ['leads', ['Leads', 'العملاء المحتملون']], ['contacts', ['Contacts', 'العملاء']], ['follow-up', ['Follow-up', 'المتابعة']], ['quotes', ['Quotes', 'عروض الأسعار']], ['forecast', ['Forecast', 'التوقعات']], ['performance', ['Performance', 'الأداء']]],
    '/finance': [['overview', ['Overview', 'نظرة عامة'], 'admin'], ['invoices', ['Invoices', 'الفواتير'], 'admin'], ['collections', ['Collections', 'التحصيل']], ['expenses', ['Expenses', 'المصروفات'], 'admin'], ['bank', ['Bank', 'البنك'], 'admin'], ['ledger', ['Ledger', 'دفتر الحركات'], 'admin'], ['recurring', ['Repeating', 'المتكررة'], 'admin'], ['budgets', ['Budgets', 'الميزانيات'], 'admin'], ['reports', ['Reports', 'التقارير'], 'admin'], ['assistant', ['Assistant', 'المساعد'], 'admin'], ['settings', ['Settings', 'الإعدادات'], 'admin']],
    '/support': [['tickets', ['Tickets', 'التذاكر']], ['overview', ['Overview', 'نظرة عامة']], ['articles', ['Articles', 'المقالات']], ['help', ['Help page', 'صفحة المساعدة']], ['macros', ['Ready replies', 'ردود جاهزة']], ['team', ['Performance', 'الأداء'], 'admin'], ['settings', ['Settings', 'الإعدادات']]],
    '/call-center': [['calls', ['Calls', 'المكالمات']], ['appointments', ['Appointments', 'المواعيد']], ['insights', ['Insights', 'التحليل']], ['setup', ['Setup', 'الإعداد']]],
    '/warehouse': [['overview', ['Overview', 'نظرة عامة']], ['items', ['Items', 'الأصناف']], ['places', ['Places', 'الأماكن']], ['shipments', ['Shipments', 'الشحنات']], ['assistant', ['Assistant', 'المساعد']], ['autopilot', ['Autopilot', 'الطيار الآلي'], 'admin']],
    '/hr': [['employees', ['Employees', 'الموظفون'], 'manager'], ['attendance', ['Attendance', 'الحضور'], 'admin'], ['payslips', ['Payslips', 'القسائم'], 'admin'], ['leaves', ['Leaves', 'الإجازات'], 'manager'], ['hiring', ['Hiring', 'التوظيف'], 'admin'], ['papers', ['Papers', 'الوثائق'], 'admin'], ['reviews', ['Reviews', 'التقييمات'], 'admin'], ['access', ['Team access', 'حسابات الفريق'], 'admin'], ['me', ['My file', 'ملفي']], ['companies', ['Company leads', 'شركات مرشّحة']]],
    '/time': [['timer', ['Timer', 'المؤقت']], ['tasks', ['Tasks', 'المهام']], ['calendar', ['Calendar', 'التقويم']], ['planner', ['Planner', 'المخطط'], 'admin'], ['shifts', ['Shifts', 'الورديات']], ['projects', ['Projects', 'المشاريع']], ['timesheet', ['Week sheet', 'كشف الأسبوع']]],
    '/legal-advisor': [['documents', ['Documents', 'المستندات'], 'admin'], ['ask', ['Ask', 'اسأل']], ['check', ['Check a document', 'مراجعة مستند']], ['templates', ['Templates', 'النماذج'], 'admin'], ['dates', ['Dates', 'المواعيد'], 'admin']],
    '/website': [['check', ['Check my site', 'فحص الموقع']], ['build', ['Site builder', 'باني المواقع']], ['pages', ['My pages', 'صفحاتي']], ['domains', ['Domains', 'الدومينات']], ['visitors', ['Visitors', 'الزوار']], ['watch', ['Watching', 'المراقبة']]],
    '/reputation-intelligence': [['overview', ['Overview', 'نظرة عامة']], ['reviews', ['Reviews', 'الآراء']], ['health', ['Score and alerts', 'الدرجة والتنبيهات']], ['sources', ['Sources', 'المصادر']], ['reports', ['Reports', 'التقارير']], ['guard', ['Protect and compete', 'الحماية والمنافسة'], 'manager'], ['ask', ['Ask for reviews', 'طلب التقييم']]],
    '/google-scoring': [['score', ['Score', 'الدرجة']], ['tools', ['Posts and data', 'منشورات وبيانات']], ['competitors', ['Competitors', 'المنافسون']]],
    '/operations-hub': [['today', ['Today', 'اليوم']], ['approvals', ['Approvals', 'الموافقات']], ['meetings', ['Meetings', 'الاجتماعات']], ['goals', ['Goals', 'الأهداف']], ['week', ['Week', 'الأسبوع']], ['numbers', ['Numbers', 'الأرقام']], ['hub', ['AI hub', 'إعدادات المركز'], 'admin'], ['settings', ['Business details', 'بيانات النشاط'], 'admin']],
    '/smart-automations': [['automations', ['Automations', 'الأتمتة']], ['rules', ['Simple rules', 'قواعد بسيطة']], ['runs', ['Runs', 'السجل']]],
    '/brand-voice': [['voice', ['Voice', 'النبرة']], ['profile', ['Business profile', 'ملف النشاط']]],
    '/usage': [['costs', ['Costs', 'التكاليف'], 'admin'], ['plan', ['This month', 'هذا الشهر']], ['people', ['People', 'الأشخاص']]],
    '/products': [['products', ['Products', 'المنتجات']], ['services', ['Services', 'الخدمات']], ['warehouses', ['Warehouses', 'المستودعات']], ['stock', ['Stock', 'المخزون']], ['orders', ['Orders', 'الطلبات']], ['procedures', ['Fulfilment', 'التجهيز']], ['purchases', ['Purchases', 'المشتريات'], 'admin'], ['suppliers', ['Suppliers', 'الموردون'], 'admin'], ['insights', ['Insights', 'التحليل'], 'admin'], ['settings', ['Settings', 'الإعدادات']]],
};
