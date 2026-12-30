'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Head, usePage } from '@/lib/inertia';
import axios from 'axios';
import {
    BarChart3, Bell, FileText, Image as ImageIcon, LayoutDashboard, LayoutList, Mail, Megaphone, MousePointerClick, PenSquare,
    Plus, Rss, Target, TrendingUp, type LucideIcon,
} from 'lucide-react';
import AppLayout from '@components/Layout/AppLayout';
import PageHeader, { InsidePage } from '@components/UI/PageHeader';
import Tabs from '@components/UI/Tabs';
import MetaAdsManagerPanel from '@components/Ads/MetaAdsManagerPanel';
import TikTokAdsManagerPanel from '@components/Ads/TikTokAdsManagerPanel';
import LinkedInAdsManagerPanel from '@components/Ads/LinkedInAdsManagerPanel';
import TwitterAdsManagerPanel from '@components/Ads/TwitterAdsManagerPanel';
import GoogleAdsManagerPanel from '@components/Ads/GoogleAdsManagerPanel';
import PageInsightsPanel from '@components/Insights/PageInsightsPanel';
import MediaLibrary from '@components/Media/MediaLibrary';
import NotificationsPanel from '@components/Notifications/NotificationsPanel';
import { MetaIcon, TikTokIcon, LinkedInIcon, XIcon, GoogleIcon } from '@components/Layout/brandIcons';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';
import Ads from '@/modules/marketing/ads';
import Analytics from '@/modules/marketing/analytics';
import Campaigns from '@/modules/marketing/campaigns';
import Compose from '@/modules/marketing/compose';
import { Content, Timeline } from '@/modules/marketing/content';
import Emails from '@/modules/marketing/emails';
import Overview from '@/modules/marketing/overview';
import Planning from '@/modules/marketing/planning';
import Reports from '@/modules/marketing/reports';

type Tab =
    | 'overview'
    | 'compose'
    | 'content'
    | 'timeline'
    | 'media'
    | 'campaigns'
    | 'ads'
    | 'strategy'
    | 'meta-ads'
    | 'tiktok-ads'
    | 'linkedin-ads'
    | 'x-ads'
    | 'google-ads'
    | 'email'
    | 'analytics'
    | 'page-insights'
    | 'notifications'
    | 'reports';

type IconComp = LucideIcon | ((p: { size?: number; className?: string }) => ReactNode);

const TABS: { key: Tab; labelKey: string; icon: IconComp }[] = [
    { key: 'overview',      labelKey: 'mkt.tab.overview',      icon: LayoutDashboard },
    { key: 'compose',       labelKey: 'mkt.tab.compose',       icon: PenSquare },
    { key: 'content',       labelKey: 'mkt.tab.content',       icon: LayoutList },
    { key: 'timeline',      labelKey: 'mkt.tab.timeline',      icon: Rss },
    { key: 'media',         labelKey: 'app.media',             icon: ImageIcon },
    { key: 'campaigns',     labelKey: 'mkt.tab.campaigns',     icon: Megaphone },
    { key: 'ads',           labelKey: 'mkt.tab.ads',           icon: MousePointerClick },
    { key: 'strategy',      labelKey: 'mkt.tab.planning',      icon: Target },
    { key: 'meta-ads',      labelKey: 'app.adsManager',        icon: MetaIcon },
    { key: 'tiktok-ads',    labelKey: 'app.tiktokAdsManager',  icon: TikTokIcon },
    { key: 'linkedin-ads',  labelKey: 'app.linkedinAdsManager', icon: LinkedInIcon },
    { key: 'x-ads',         labelKey: 'app.twitterAdsManager', icon: XIcon },
    { key: 'google-ads',    labelKey: 'app.googleAdsManager',  icon: GoogleIcon },
    { key: 'email',         labelKey: 'mkt.tab.email',         icon: Mail },
    { key: 'analytics',     labelKey: 'app.analytics',         icon: BarChart3 },
    { key: 'page-insights', labelKey: 'mkt.tab.pageInsights',  icon: TrendingUp },
    { key: 'notifications', labelKey: 'notif.title',           icon: Bell },
    { key: 'reports',       labelKey: 'mkt.tab.reports',       icon: FileText },
];

const isTab = (v: string): v is Tab => TABS.some(t => t.key === v);

const readTabFromHash = (): Tab => {
    if (typeof window === 'undefined') return 'compose';
    const raw = window.location.hash.slice(1).split('?')[0];
    return isTab(raw) ? raw : 'compose';
};

export default function Marketing() {
    const { t } = useTranslation();
    const userId = usePage<PageProps>().props.auth?.user?.id;
    const [tab, setTabState] = useState<Tab>(readTabFromHash);
    const [unread, setUnread] = useState(0);

    const setTab = (next: Tab) => {
        setTabState(next);
        if (typeof window !== 'undefined') {
            history.replaceState(null, '', `#${next}`);
        }
    };

    // Keep tab in sync with hash changes (e.g., back/forward navigation)
    useEffect(() => {
        const onHash = () => setTabState(readTabFromHash());
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    // Unread count for the Notifications tab badge (as in the MayaOS design). Re-read when
    // the user leaves that tab, since they may have marked items read there.
    useEffect(() => {
        if (!userId) return;
        axios.get('/api/notifications', { params: { limit: 1, scope: 'marketing' } })
            .then(r => setUnread(Number(r.data?.unread_count) || 0))
            .catch(() => { /* badge is optional */ });
    }, [userId, tab === 'notifications']);

    const tabs = TABS.map(({ key, labelKey, icon: Icon }) => ({
        key,
        count: key === 'notifications' ? unread : undefined,
        icon: <Icon size={16} />,
        label: t(labelKey),
    }));

    return (
        <AppLayout>
            <Head title={t('app.marketing')} />

            {/* Header + tab bar stay pinned on desktop while the section scrolls (MayaOS layout).
                Negative margins cover the main area's padding so content doesn't peek around it. */}
            <div className="z-20 bg-carbon-50 lg:sticky lg:-top-8 lg:-mx-8 lg:-mt-8 lg:px-8 lg:pb-5 lg:pt-8">
                <PageHeader
                    eyebrow={t('page.eyebrow.content')}
                    title={t('app.marketing')}
                    subtitle={t('mkt.sub')}
                    className="mb-5"
                    actions={tab !== 'compose' && (
                        <button
                            type="button"
                            onClick={() => setTab('compose')}
                            className="flex items-center gap-1.5 rounded-lg bg-carbon-900 px-5 py-2.5 text-sm font-semibold text-carbon-0 transition-colors hover:bg-carbon-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                        >
                            <Plus size={15} /> {t('mkt.newPost')}
                        </button>
                    )}
                />

                <Tabs tabs={tabs} active={tab} onChange={setTab} ariaLabel={t('mkt.tab.aria')} className="lg:mb-0" />
            </div>

            <InsidePage.Provider value>
            <div key={tab} className="animate-in fade-in-0 duration-200">

            {tab === 'overview'      && <Overview />}
            {tab === 'content'       && <Content />}
            {tab === 'timeline'      && <Timeline />}
            {tab === 'campaigns'     && <Campaigns />}
            {tab === 'ads'           && <Ads />}
            {tab === 'email'         && <Emails />}
            {tab === 'reports'       && <Reports />}
            {tab === 'compose'       && <Compose />}
            {tab === 'strategy'      && <Planning />}
            {tab === 'meta-ads'      && <MetaAdsManagerPanel />}
            {tab === 'tiktok-ads'    && <TikTokAdsManagerPanel />}
            {tab === 'linkedin-ads'  && <LinkedInAdsManagerPanel />}
            {tab === 'x-ads'         && <TwitterAdsManagerPanel />}
            {tab === 'google-ads'    && <GoogleAdsManagerPanel />}
            {tab === 'media'         && <MediaLibrary />}
            {tab === 'analytics'     && <Analytics />}
            {tab === 'page-insights' && <PageInsightsPanel />}
            {tab === 'notifications' && <NotificationsPanel />}
            </div>
            </InsidePage.Provider>
        </AppLayout>
    );
}
