'use client';

import { useEffect, useState } from 'react';
import AppLayout from '@components/Layout/AppLayout';
import PageHeader from '@components/UI/PageHeader';
import Tabs from '@components/UI/Tabs';
import { Head, usePage } from '@/lib/inertia';
import Person from '@/modules/account/profile';
import Security from '@/modules/account/security';
import { Subscription, Workspace } from '@/modules/account/workspace';
import Alerts from '@/modules/alerts';
import { Loading, type Row, useApi, useWords } from '@/modules/kit';

const TABS = ['profile', 'subscription', 'workspace', 'notifications', 'security'] as const;
type Tab = (typeof TABS)[number];
/** Near misses and older names, so a link never ends on the wrong tab. */
const ALIAS: Record<string, Tab> = {
    notification: 'notifications', 'notification-settings': 'notifications', business: 'workspace', 'business-profile': 'workspace', brand: 'workspace', team: 'workspace', knowledge: 'workspace', email: 'workspace',
    plan: 'subscription', billing: 'subscription', sessions: 'security', password: 'security',
};

/** `?section=security` and `#security` both work. */
function tabFromLocation(): Tab {
    if (typeof window === 'undefined') return 'profile';
    const wanted = (new URLSearchParams(window.location.search).get('section') ?? window.location.hash.slice(1)).toLowerCase();
    const tab = ALIAS[wanted] ?? wanted;
    return (TABS as readonly string[]).includes(tab) ? (tab as Tab) : 'profile';
}

export default function Profile() {
    const { tr } = useWords();
    const { url } = usePage();
    const [tab, setTab] = useState<Tab>(tabFromLocation);
    const { data, error, reload } = useApi<{ user: Row }>('/api/profile');
    const names: Record<Tab, string> = {
        profile: tr('Profile', 'الملف الشخصي'), subscription: tr('Subscription', 'الاشتراك'), workspace: tr('Workspace', 'مساحة العمل'), notifications: tr('Notifications', 'الإشعارات'), security: tr('Security', 'الأمان'),
    };

    useEffect(() => {
        const sync = () => setTab(tabFromLocation());
        sync();
        window.addEventListener('hashchange', sync);
        return () => window.removeEventListener('hashchange', sync);
    }, [url]);
    const choose = (next: Tab) => {
        setTab(next);
        window.history.replaceState(null, '', `/profile?section=${next}`);
    };
    const title = tr('Account', 'حسابي');

    return (
        <AppLayout>
            <Head title={title} />
            <PageHeader title={title} subtitle={tr('Your profile, plan, notifications and security.', 'ملفك واشتراكك وإشعاراتك وأمان حسابك.')} />
            <div className="items-start lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-6">
            <Tabs side className="lg:sticky lg:top-20 lg:mb-0" tabs={TABS.map((key) => ({ key, label: names[key] }))} active={tab} onChange={choose} ariaLabel={tr('Account sections', 'أقسام الحساب')} />
            <div className="min-w-0">
            {tab === 'subscription' ? <Subscription />
                : tab === 'workspace' ? <Workspace />
                : tab === 'notifications' ? <Alerts />
                : !data ? <Loading error={error} reload={reload} />
                : tab === 'security' ? <Security person={data.user} reload={reload} />
                : <Person person={data.user} reload={reload} />}
            </div>
            </div>
        </AppLayout>
    );
}
