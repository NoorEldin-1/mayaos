'use client';

import { useEffect, useState } from 'react';
import { Head, Link, usePage } from '@/lib/inertia';
import axios from 'axios';
import { AlertTriangle, ArrowLeft, ArrowRight, BarChart3, CalendarClock, CalendarPlus, CheckCircle2, Plug } from 'lucide-react';
import AppLayout from '@components/Layout/AppLayout';
import PageHeader from '@components/UI/PageHeader';
import Panel from '@components/UI/Panel';
import { HomeScene } from '@/scenes/home';
import KpiCard from '@components/UI/KpiCard';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';

interface Stats {
    queued:    number;
    published: number;
    errors:    number;
    total:     number;
}

export default function Dashboard() {
    const { t, isRtl } = useTranslation();
    const { auth, organization } = usePage<PageProps>().props;
    const [stats, setStats]                = useState<Stats | null>(null);
    const [integrationCount, setIntCount]  = useState<number | null>(null);
    const [suggestSetup, setSuggestSetup]  = useState(false);

    useEffect(() => {
        axios.get('/api/analytics/overview')
            .then(r => setStats(r.data.totals))
            .catch(() => setStats({ queued: 0, published: 0, errors: 0, total: 0 }));

        // Social channels only — paid-ads and messaging connections are a
        // different kind of thing and shouldn't inflate this count.
        axios.get('/api/integrations', { params: { organic: 1 } })
            .then(r => setIntCount(Array.isArray(r.data) ? r.data.length : 0))
            .catch(() => setIntCount(0));

        axios.get('/api/onboarding').then(r => setSuggestSetup(r.data.suggest === true)).catch(() => undefined);
    }, []);

    const Arrow = isRtl ? ArrowLeft : ArrowRight;

    return (
        <AppLayout>
            <Head title={t('app.launches')} />

            <div className="mx-auto flex max-w-[1560px] flex-col gap-5">
                <PageHeader
                    className="mb-1"
                    eyebrow={
                        <>
                            {organization?.name}
                            {organization?.subscription_tier && <> · <span className="text-brand">{organization.subscription_tier}</span></>}
                        </>
                    }
                    title={<>{t('dashboard.welcome')}, {auth.user?.name} 👋</>}
                    actions={
                        <Link
                            href="/calendar"
                            className="inline-flex h-10 items-center gap-2 rounded-lg bg-carbon-900 px-4 text-sm font-semibold text-carbon-0 transition-colors hover:bg-carbon-800"
                        >
                            <CalendarPlus size={15} />
                            {t('dashboard.qa.schedule.title')}
                        </Link>
                    }
                />

                {suggestSetup && (
                    <section aria-labelledby="setup-title" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-carbon-200 bg-card px-5 py-4">
                        <div className="min-w-0 max-w-xl">
                            <h2 id="setup-title" className="text-pretty text-sm font-semibold text-carbon-900">{t('dashboard.setup.title')}</h2>
                            <p className="mt-0.5 text-pretty text-xs text-carbon-600">{t('dashboard.setup.body')}</p>
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => { setSuggestSetup(false); void axios.post('/api/onboarding/dismiss').catch(() => undefined); }}
                                className="h-9 rounded-lg px-3 text-xs font-semibold text-carbon-600 transition-colors hover:bg-carbon-100 hover:text-carbon-900"
                            >
                                {t('dashboard.setup.later')}
                            </button>
                            <Link href="/onboarding" className="inline-flex h-9 items-center rounded-lg bg-carbon-900 px-4 text-xs font-semibold text-carbon-0 transition-colors hover:bg-carbon-800">{t('dashboard.setup.start')}</Link>
                        </div>
                    </section>
                )}

                {stats && stats.errors > 0 && (
                    <Link
                        href="/analytics"
                        className="group flex items-center justify-between gap-4 rounded-2xl border border-error-border bg-error-bg px-5 py-4 transition-colors"
                    >
                        <div className="flex items-center gap-3">
                            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-card text-error">
                                <AlertTriangle size={18} />
                            </span>
                            <div>
                                <p className="text-sm font-semibold text-carbon-900">
                                    {stats.errors} {stats.errors === 1 ? t('dashboard.failed') : t('dashboard.failedMany')}
                                </p>
                                <p className="text-xs text-carbon-600">{t('dashboard.reviewRetry')}</p>
                            </div>
                        </div>
                        <Arrow size={16} className="shrink-0 text-error transition-transform group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5" />
                    </Link>
                )}

                <HomeScene />

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                    <KpiCard
                        href="/calendar"
                        label={t('dashboard.queued')}
                        hint={t('dashboard.queued.hint')}
                        value={stats?.queued ?? null}
                        icon={CalendarClock}
                        accent="blaze"
                    />
                    <KpiCard
                        href="/integrations"
                        label={t('dashboard.connected')}
                        hint={t('dashboard.connected.hint')}
                        value={integrationCount}
                        icon={Plug}
                        accent="pulse"
                    />
                    <KpiCard
                        href="/analytics"
                        label={t('dashboard.published')}
                        hint={t('dashboard.published.hint')}
                        value={stats?.published ?? null}
                        icon={CheckCircle2}
                        accent="success"
                    />
                </div>

                <Panel title={t('dashboard.getStarted')} sub={t('dashboard.getStarted.body')}>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        <QuickAction href="/integrations" icon={Plug}         step={1} title={t('dashboard.qa.connect.title')}  subtitle={t('dashboard.qa.connect.subtitle')} />
                        <QuickAction href="/calendar"     icon={CalendarPlus} step={2} title={t('dashboard.qa.schedule.title')} subtitle={t('dashboard.qa.schedule.subtitle')} />
                        <QuickAction href="/analytics"    icon={BarChart3}    step={3} title={t('dashboard.qa.review.title')}   subtitle={t('dashboard.qa.review.subtitle')} />
                    </div>
                </Panel>
            </div>
        </AppLayout>
    );
}

function QuickAction({ href, icon: Icon, step, title, subtitle }: {
    href: string; icon: typeof Plug; step: number; title: string; subtitle: string;
}) {
    return (
        <Link
            href={href}
            className="group flex flex-col gap-3 rounded-xl border border-carbon-200 bg-carbon-50 p-4 transition-all hover:border-carbon-300 hover:bg-card hover:shadow-card"
        >
            <div className="flex items-center justify-between">
                <span className="grid size-9 place-items-center rounded-xl bg-pulse-600 text-white shadow-card">
                    <Icon size={17} />
                </span>
                <span className="font-mono text-xs text-carbon-400">0{step}</span>
            </div>
            <div>
                <span className="block text-sm font-semibold text-carbon-900">{title}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-carbon-500">{subtitle}</span>
            </div>
        </Link>
    );
}
