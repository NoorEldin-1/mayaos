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
