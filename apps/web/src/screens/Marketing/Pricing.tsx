'use client';

import { useState } from 'react';
import { Link } from '@/lib/inertia';
import { Check, Plus } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { MarketingButton } from '@components/Marketing/primitives';
import CtaBand from '@components/Kha/CtaBand';
import { useTranslation } from '@hooks/useTranslation';
import { Row, useApi, useWords } from '@/modules/kit';
import { cn } from '@/lib/utils';

type Cycle = 'monthly' | 'yearly';

const PLANS: { key: 'free' | 'pro' | 'team'; features: string[]; highlight?: boolean }[] = [
    { key: 'free', features: ['f1', 'f2', 'f3', 'f4', 'f5'] },
    { key: 'pro',  features: ['f3', 'f4', 'f5', 'f6'], highlight: true },
    { key: 'team', features: ['f3', 'f4', 'f5', 'f6', 'f7'] },
];

const FAQS = ['q1', 'q2', 'q3', 'q4'];

export default function Pricing() {
    const [cycle, setCycle] = useState<Cycle>('yearly');
    const { t } = useTranslation();
    const { num } = useWords();
    // The prices and limits the platform admin set, the same ones the payment uses.
    const paid = useApi<Row>('/api/public/plans').data?.plans as Row | undefined;
    const limits = (plan: Row): string[] => ([['channels', plan.channels, 'channelsUnl'], ['posts', plan.posts_per_month, 'postsUnl'], ['team', plan.team_members, 'teamUnl']] as const)
        .filter(([, n]) => n !== 0).map(([key, n, unlimited]) => (n === -1 ? t(`billing.f.${unlimited}`) : t(`billing.f.${key}`).replace(':n', num(n))));

    return (
        <MarketingLayout
            title={t('pricing.head.title')}
            description={t('pricing.head.description')}
        >
            <MarketingHero
                eyebrow={t('pricing.hero.eyebrow')}
                title={t('pricing.hero.title')}
                subtitle={t('pricing.hero.subtitle')}
            >
                {/* Billing toggle */}
                <div className="mt-8 inline-flex rounded-full bg-carbon-100 p-1" role="tablist">
                    {(['monthly', 'yearly'] as Cycle[]).map(c => (
                        <button
                            key={c}
                            type="button"
                            role="tab"
                            aria-selected={cycle === c}
                            onClick={() => setCycle(c)}
                            className={cn(
                                'h-9 rounded-full px-5 text-body-sm font-medium transition-all',
                                cycle === c ? 'bg-card text-carbon-900 shadow-sidebar-card' : 'text-carbon-500 hover:text-carbon-900',
                            )}
                        >
                            {t(`pricing.cycle.${c}`)}
                        </button>
                    ))}
                </div>
            </MarketingHero>

            {/* Plans grid */}
            <section className="mx-auto grid w-full max-w-6xl gap-5 px-5 pb-20 pt-6 md:grid-cols-3 lg:px-8">
                {PLANS.map(p => {
                    const plan: Row | undefined = p.key === 'free' ? { amount_monthly: 0, amount_yearly: 0 } : paid?.[p.key.toUpperCase()];
                    // Taken off sale in the admin.
                    if (paid && !plan) return null;
                    const price = plan && (cycle === 'monthly' ? plan.amount_monthly : Math.round(plan.amount_yearly / 12));
                    return (
                        <div
                            key={p.key}
                            className={cn(
                                'relative flex flex-col rounded-2xl border bg-card p-7 text-start',
                                p.highlight
                                    ? 'border-transparent shadow-card-hover ring-2 ring-pulse-500'
                                    : 'border-carbon-200 shadow-card',
                            )}
                        >
                            {p.highlight && (
                                <span className="absolute -top-3 start-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-brand-gradient px-3 py-1 text-caption font-semibold text-white rtl:translate-x-1/2">
                                    {t('pricing.popular')}
                                </span>
                            )}
                            <h3 className="font-display text-h3 text-carbon-900">{t(`pricing.plan.${p.key}.name`)}</h3>
                            <p className="mt-1 min-h-[40px] text-body-sm text-carbon-500">{t(`pricing.plan.${p.key}.tagline`)}</p>

                            <div className="mt-6 mb-6">
                                <div className="flex items-baseline gap-1.5">
                                    <span className="font-display text-5xl font-bold tracking-[-1.5px] text-carbon-900 tabular-nums" dir="ltr">${price ?? '—'}</span>
                                    <span className="text-body-sm text-carbon-500">
                                        {p.key === 'free' ? t('pricing.forever') : t('pricing.perMonth')}
                                    </span>
                                </div>
                                <p className={cn('mt-1 min-h-[18px] text-caption text-carbon-500', !(cycle === 'yearly' && p.key !== 'free' && plan) && 'invisible')}>
                                    {t('pricing.billedAnnually').replace('{yearly}', String(plan?.amount_yearly ?? 0))}
                                </p>
                            </div>

                            <MarketingButton
                                href="/register"
                                variant={p.highlight ? 'primary' : 'outline'}
                                full
                                className="mb-7"
                            >
                                {t(`pricing.plan.${p.key}.cta`)}
                            </MarketingButton>

                            <ul className="flex flex-col gap-3 border-t border-carbon-200 pt-6 text-body-sm">
                                {[...(plan && p.key !== 'free' ? limits(plan) : []), ...p.features.map(f => t(`pricing.plan.${p.key}.${f}`))].map(line => (
                                    <li key={line} className="flex items-start gap-2.5">
                                        <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-success-bg text-success">
                                            <Check size={11} strokeWidth={3} />
                                        </span>
                                        <span className="text-carbon-700">{line}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    );
                })}
            </section>

            <section className="mx-auto w-full max-w-3xl px-5 pb-24 lg:px-8">
                <h2 className="text-center font-display text-h2 text-carbon-900">{t('pricing.faq.title')}</h2>
                <div className="mt-8 divide-y divide-carbon-200 rounded-2xl border border-carbon-200 bg-card shadow-card">
                    {FAQS.map(qKey => (
                        <details key={qKey} className="group px-5 sm:px-6">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-start text-body font-semibold text-carbon-900 [&::-webkit-details-marker]:hidden">
                                {t(`pricing.faq.${qKey}`)}
                                <span className="grid size-7 shrink-0 place-items-center rounded-full border border-carbon-200 text-carbon-500 transition-all group-open:rotate-45 group-open:border-carbon-900 group-open:bg-carbon-900 group-open:text-carbon-0">
                                    <Plus size={14} />
                                </span>
                            </summary>
                            <p className="pb-5 pe-12 text-start text-body leading-relaxed text-carbon-500">{t(`pricing.faq.${qKey.replace('q', 'a')}`)}</p>
                        </details>
                    ))}
                </div>
                <div className="mt-8 text-center">
                    <Link href="/enterprise" className="text-body-sm underline-offset-4 hover:underline font-medium text-carbon-600 transition-colors hover:text-carbon-900">
                        {t('pricing.faq.contact')}
                    </Link>
                </div>
            </section>

            <CtaBand />
        </MarketingLayout>
    );
}
