import type React from 'react';
import {
    Activity, BarChart3, Bot, Briefcase, CalendarDays, Clock, CreditCard, DollarSign, FileText, Gauge, Gavel,
    Headset, Image as ImageIcon, LayoutDashboard, Megaphone, MessageSquare, Mic, Monitor, Package,
    Plug, Search, Settings, Shield, ShieldCheck, Sparkles, Target, UserCircle, Users, type LucideIcon,
} from 'lucide-react';
import { MetaIcon, TikTokIcon, LinkedInIcon, XIcon, GoogleIcon } from './brandIcons';

export interface NavItem {
    /** Translation key for the label. */
    labelKey: string;
    href:     string;
    icon:     LucideIcon | ((props: { size?: number; className?: string }) => React.ReactElement);
    /** Shown with a "Soon" badge; opens the Coming-soon page for this module. */
    soon?:    boolean;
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
];

/**
 * Modules from the MayaOS design that have no backend here yet. Each opens a
 * "Coming soon" page (routes/web.php → App/ComingSoon). The slug is the URL path.
 */
export const SOON_MODULES: { slug: string; icon: LucideIcon }[] = [
    { slug: 'operations-hub',          icon: Activity },
    { slug: 'sales',                   icon: Briefcase },
    { slug: 'hr',                      icon: Users },
    { slug: 'finance',                 icon: DollarSign },
    { slug: 'products',                icon: Package },
    { slug: 'time',                    icon: Clock },
    { slug: 'legal-advisor',           icon: Gavel },
    { slug: 'support',                 icon: Headset },
    { slug: 'call-center',             icon: Mic },
    { slug: 'website',                 icon: Monitor },
    { slug: 'smart-automations',       icon: Sparkles },
    { slug: 'reputation-intelligence', icon: ShieldCheck },
    { slug: 'google-scoring',          icon: Search },
    { slug: 'usage',                   icon: Gauge },
    { slug: 'ai-agent',                icon: Bot },
];

export const SOON_NAV: NavSection = {
    titleKey: 'shell.section.soon',
    items: SOON_MODULES.map(m => ({ labelKey: `module.${m.slug}`, href: `/${m.slug}`, icon: m.icon, soon: true })),
};

/** Bottom of the sidebar: integrations + account pages. */
export const SECONDARY_NAV: NavItem[] = [
    { labelKey: 'app.integrations', href: '/integrations', icon: Plug },
    { labelKey: 'app.profile',      href: '/profile',      icon: UserCircle },
    { labelKey: 'app.billing',      href: '/billing',      icon: CreditCard },
    { labelKey: 'app.settings',     href: '/settings',     icon: Settings },
];

export const ADMIN_NAV_ITEM: NavItem = { labelKey: 'shell.admin', href: '/admin', icon: Shield };
export const DOCS_NAV_ITEM: NavItem = { labelKey: 'shell.documentation', href: '/docs', icon: FileText };
