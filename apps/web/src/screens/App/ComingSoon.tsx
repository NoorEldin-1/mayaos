'use client';

import { Head, Link } from '@/lib/inertia';
import { ArrowLeft, ArrowRight, Sparkles } from 'lucide-react';
import AppLayout from '@components/Layout/AppLayout';
import { PRIMARY_NAV, SOON_MODULES } from '@components/Layout/nav';
import { useTranslation } from '@hooks/useTranslation';

/**
 * Placeholder for modules from the MayaOS design that have no backend here
 * yet. One route (src/app/[...path]) renders this for every slug in SOON_MODULES.
 */
export default function ComingSoon({ module }: { module: string }) {
    const { t, isRtl } = useTranslation();

    const entry = SOON_MODULES.find(m => m.slug === module);
    const Icon  = entry?.icon ?? Sparkles;
    const label = t(`module.${module}`);
    const mission = t(`module.${module}.mission`);

    // Live pages a user can jump to instead.
    const available = PRIMARY_NAV[0].items.filter(i => i.href !== '/dashboard').slice(0, 4);
    const Arrow = isRtl ? ArrowLeft : ArrowRight;
    const Back  = isRtl ? ArrowRight : ArrowLeft;

    return (
        <AppLayout>
            <Head title={label} />

            <div className="flex min-h-[calc(100vh-10rem)] items-center justify-center">
                <div className="w-full max-w-md text-center">
                    <span className="mx-auto mb-6 flex size-14 items-center justify-center rounded-2xl bg-brand-gradient shadow-card">
                        <Icon size={26} className="text-white" />
                    </span>
                    <div className="mb-2 font-mono text-xs uppercase tracking-[1.5px] text-carbon-500">
                        {t('soon.badge')}
                    </div>
                    <h1 dir="auto" className="font-display text-3xl font-bold tracking-[-0.6px] text-carbon-900">
                        {label}
                    </h1>
                    {mission && mission !== `module.${module}.mission` && (
                        <p dir="auto" className="mx-auto mt-3 max-w-sm text-body font-medium leading-relaxed text-carbon-700">
                            {mission}
                        </p>
                    )}
                    <p dir="auto" className="mx-auto mt-2 max-w-sm text-body-sm leading-relaxed text-carbon-500">
                        {t('soon.body').replace(':module', label)}
                    </p>

                    <div className="mt-10 text-start">
                        <div className="mb-3 text-center text-xs font-semibold uppercase tracking-[0.4px] text-carbon-500">
                            {t('soon.availableNow')}
                        </div>
                        <div className="flex flex-col gap-2">
                            {available.map(item => {
                                const ItemIcon = item.icon;
                                return (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        className="group flex items-center justify-between gap-3 rounded-xl border border-carbon-200 bg-card px-4 py-3 text-sm font-medium text-carbon-900 transition-shadow hover:border-carbon-300 hover:shadow-card"
                                    >
                                        <span className="flex items-center gap-3">
                                            <ItemIcon size={16} className="text-carbon-500" />
                                            {t(item.labelKey)}
                                        </span>
                                        <Arrow size={15} className="text-carbon-400 group-hover:text-carbon-600" />
                                    </Link>
                                );
                            })}
                        </div>
                    </div>

                    <Link
                        href="/dashboard"
                        className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-carbon-500 hover:text-carbon-900"
                    >
                        <Back size={14} />
                        {t('soon.backToDashboard')}
                    </Link>
                </div>
            </div>
        </AppLayout>
    );
}
