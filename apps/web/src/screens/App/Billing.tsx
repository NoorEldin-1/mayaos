'use client';

import { useEffect, useState } from 'react';
import { Head } from '@/lib/inertia';
import axios from 'axios';
import { ArrowUpRight, Check, ChevronRight, CreditCard, Smartphone, X } from 'lucide-react';
import AppLayout from '@components/Layout/AppLayout';
import PageHeader from '@components/UI/PageHeader';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { BlockedNotice, Impact, Invoices, License } from '@/modules/billing';
import { useIsAdmin, type Row } from '@/modules/kit';

interface PlanLimits {
    channels:        number;
    posts_per_month: number;
    team_members:    number;
    ai_images:       number;
    webhooks?:       boolean;
    analytics?:      boolean;
    amount_monthly?: number;
    amount_yearly?:  number;
    /** Only plans the platform added have one. */
    name?:           string | null;
}

interface BillingData {
    organization: {
        id:                      string;
        name:                    string;
        subscription_tier:       string;
        subscription_expires_at: string | null;
    };
    subscription: unknown;
    license:      Row;
    blocked:      string | null;
    customer:     boolean;
    gateways:     { stripe: boolean; paymob: boolean };
    plans:        Record<string, PlanLimits>;
}

interface Usage {
    channels:           number;
    posts_this_month:   number;
    team_members:       number;
}

type Period = 'monthly' | 'yearly';

const KNOWN = ['STANDARD', 'PRO', 'TEAM', 'ULTIMATE'];

const isUnlimited = (n: number) => n === -1 || n >= 9999;

export default function Billing() {
    const { t, lang } = useTranslation();
    const isAdmin = useIsAdmin();
    const [data, setData]       = useState<BillingData | null>(null);
    const [usage, setUsage]     = useState<Usage | null>(null);
    const [period, setPeriod]   = useState<Period>('yearly');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy]       = useState<string | null>(null);
    const [error, setError]     = useState<string | null>(null);
    // Plan the user clicked "Upgrade" on, awaiting a payment-gateway choice.
    const [pendingPlan, setPendingPlan] = useState<string | null>(null);

    const reload = () => void axios.get('/api/billing').then(r => setData(r.data)).catch(() => undefined);

    useEffect(() => {
        Promise.all([
            axios.get('/api/billing').then(r => setData(r.data)),
            // Pull what we can to compute usage; failures are silent.
            Promise.all([
                axios.get('/api/integrations').then(r => r.data?.length ?? 0).catch(() => 0),
                axios.get('/api/analytics/overview').then(r => r.data?.totals?.published ?? 0).catch(() => 0),
                axios.get('/api/settings/team').then(r => r.data?.members?.length ?? 1).catch(() => 1),
            ]).then(([channels, posts, team]) => setUsage({
                channels,
                posts_this_month: posts,
                team_members:     team,
            })),
        ])
            .catch(() => setError(t('billing.loadFailed')))
            .finally(() => setLoading(false));
    }, []);

    const subscribe = async (plan: string, gateway: 'stripe' | 'paymob') => {
        setBusy(plan); setError(null);
        try {
            const res = await axios.post('/api/billing/subscribe', { plan, period, gateway });
            if (res.data.checkout_url) {
                window.location.href = res.data.checkout_url;
                return;
            }
            setError(t('billing.checkoutEmpty'));
        } catch (e: any) {
            setError(e.response?.data?.error ?? t('billing.checkoutFailed'));
        } finally {
            setBusy(null);
        }
    };

    // Step 1: user picks a plan → open the gateway chooser.
    // Step 2 (in the modal): user picks Stripe or Paymob → subscribe().
    const chooseGateway = (gateway: 'stripe' | 'paymob') => {
        const plan = pendingPlan;
        setPendingPlan(null);
        if (plan) subscribe(plan, gateway);
    };

    const openPortal = () => {
        window.location.href = '/api/billing/portal';
    };

    const tier      = data?.organization.subscription_tier ?? 'FREE';
    const expiresAt = data?.organization.subscription_expires_at;
    const isFree    = tier === 'FREE';
    const paying    = data?.plans[tier]?.amount_monthly ?? 0;
    const locale    = undefined; // browser default digits, as before
    const n         = (v: number) => v.toLocaleString(locale);

    const features = (l: PlanLimits): string[] => [
        isUnlimited(l.channels)        ? t('billing.f.channelsUnl') : t('billing.f.channels').replace(':n', n(l.channels)),
        isUnlimited(l.posts_per_month) ? t('billing.f.postsUnl')    : t('billing.f.posts').replace(':n', n(l.posts_per_month)),
        l.team_members === -1 ? t('billing.f.teamUnl')
            : l.team_members === 0 ? t('billing.f.solo')
            : t('billing.f.team').replace(':n', n(l.team_members)),
        isUnlimited(l.ai_images) ? t('billing.f.aiUnl') : t('billing.f.ai').replace(':n', n(l.ai_images)),
        ...(l.analytics ? [t('billing.f.analytics')] : []),
        ...(l.webhooks  ? [t('billing.f.webhooks')]  : []),
    ];

    return (
        <AppLayout>
            <Head title={t('app.billing')} />
            <div className="mx-auto flex max-w-[1200px] flex-col gap-6">
                <PageHeader
                    className="mb-0"
                    eyebrow={t('page.eyebrow.account')}
                    title={t('billing.title')}
                    subtitle={t('billing.subtitle')}
                    actions={!isFree && (
                        <button
                            onClick={openPortal}
                            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-carbon-200 bg-card px-4 text-sm font-medium text-carbon-800 transition-colors hover:bg-carbon-50"
                        >
                            {t('billing.manageShort')} <ArrowUpRight size={15} className="rtl:-scale-x-100" />
                        </button>
                    )}
                />

                {error && (
                    <div dir="auto" className="rounded-xl border border-error-border bg-error-bg px-4 py-3 text-[13px] text-error">
                        {error}
                    </div>
                )}

                <BlockedNotice reason={data?.blocked ?? null} />
                {!loading && data && !isAdmin && <p className="text-body-sm text-carbon-500">{lang === 'ar' ? 'يدير الاشتراك مالك مساحة العمل أو أحد مسؤوليها فقط.' : 'Only the workspace owner or an admin can manage billing.'}</p>}

                {loading ? (
                    <div className="flex flex-col gap-4">
                        <div className="h-[180px] animate-pulse rounded-2xl bg-carbon-100" />
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                            {[0, 1, 2, 3].map(i => <div key={i} className="h-[380px] animate-pulse rounded-2xl bg-carbon-100" />)}
                        </div>
                    </div>
                ) : data ? (
                    <>
                        {/* Current plan summary */}
                        <section className="flex flex-col gap-5 rounded-2xl border border-carbon-200 bg-card p-6">
                            <div>
                                <p className="mb-1.5 font-mono text-[11px] uppercase tracking-[1.2px] text-carbon-500">
                                    {t('billing.currentPlan')}
                                </p>
                                <div className="flex items-center gap-2.5">
                                    <span className="font-display text-[26px] font-bold tracking-[-0.5px] text-carbon-900">{tier}</span>
                                    {isFree
                                        ? <span className="rounded-full bg-carbon-100 px-2 py-0.5 text-[11px] font-medium text-carbon-500">{t('billing.freeForever')}</span>
                                        : <span className="rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-semibold text-success">{t('billing.active')}</span>
                                    }
                                </div>
                                {expiresAt && (
                                    <p className="mt-1 text-[12px] text-carbon-500">
                                        {t('billing.renews')} {new Date(expiresAt).toLocaleDateString(locale, { dateStyle: 'medium' })}
                                    </p>
                                )}
                            </div>

                            {/* Usage bars */}
                            {usage && data.plans[tier] && (
                                <div className="grid grid-cols-1 gap-5 border-t border-carbon-100 pt-5 sm:grid-cols-3">
                                    <UsageStat
                                        label={t('billing.usage.channels')}
                                        current={usage.channels}
                                        limit={data.plans[tier]?.channels ?? 3}
                                        fmt={n}
                                    />
                                    <UsageStat
                                        label={t('billing.usage.posts')}
                                        current={usage.posts_this_month}
                                        limit={data.plans[tier]?.posts_per_month ?? 30}
                                        fmt={n}
                                    />
                                    <UsageStat
                                        label={t('billing.usage.team')}
                                        current={usage.team_members}
                                        limit={(data.plans[tier]?.team_members ?? 0) + 1}
                                        fmt={n}
                                    />
                                </div>
                            )}
                        </section>

                        <License data={data} reload={reload} />

                        {/* Billing period toggle */}
                        <div className="flex items-center justify-center pt-2">
                            <div role="tablist" className="inline-flex gap-0.5 rounded-full bg-carbon-100 p-1">
                                {(['monthly', 'yearly'] as Period[]).map(p => (
                                    <button
                                        key={p}
                                        role="tab"
                                        aria-selected={period === p}
                                        onClick={() => setPeriod(p)}
                                        className={cn(
                                            'inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium transition-all',
                                            period === p ? 'bg-card text-carbon-900 shadow-sidebar-card' : 'text-carbon-500 hover:text-carbon-900',
                                        )}
                                    >
                                        {p === 'monthly' ? t('billing.monthlyShort') : t('billing.yearlyShort')}
                                        {p === 'yearly' && (
                                            <span className="rounded-full bg-success-bg px-1.5 py-0.5 text-[10px] font-semibold text-success">{t('billing.yearlySave')}</span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Plan grid */}
                        <div className="grid grid-cols-1 gap-4 pt-2 md:grid-cols-2 lg:grid-cols-4">
                            {Object.keys(data.plans).map(planKey => {
                                const limits     = data.plans[planKey];
                                if (!limits) return null;
                                const price      = { monthly: limits.amount_monthly ?? 0, yearly: limits.amount_yearly ?? 0 };
                                const isCurrent  = tier === planKey;
                                const isDowngrade = price.monthly < paying;
                                const isHighlight = planKey === 'PRO';
                                const periodPrice = period === 'yearly' ? Math.round(price.yearly / 12) : price.monthly;

                                return (
                                    <div
                                        key={planKey}
                                        className={cn(
                                            'relative flex flex-col rounded-2xl border bg-card p-6 transition-shadow',
                                            isCurrent
                                                ? 'border-pulse-500 ring-4 ring-pulse-500/10'
                                                : isHighlight
                                                    ? 'border-carbon-900 shadow-card-hover'
                                                    : 'border-carbon-200 hover:shadow-card',
                                        )}
                                    >
                                        {isHighlight && !isCurrent && (
                                            <span className="absolute -top-3 start-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-carbon-900 px-3 py-1 text-[10px] font-semibold text-carbon-0 rtl:translate-x-1/2">
                                                {t('billing.popular')}
                                            </span>
                                        )}

                                        <div className="mb-4">
                                            <h3 className="font-mono text-[12px] font-semibold uppercase tracking-[1.2px] text-carbon-500">{limits.name ?? planKey}</h3>
                                            <p className="mt-1 min-h-[36px] text-[13px] leading-snug text-carbon-600">{KNOWN.includes(planKey) && t(`billing.tag.${planKey}`)}</p>
                                        </div>

                                        <div className="mb-5">
                                            <span className="font-display text-[40px] font-bold leading-none tracking-[-1px] text-carbon-900" dir="ltr">${periodPrice}</span>
                                            <span className="ms-1 text-[13px] text-carbon-500">{t('billing.perMonth')}</span>
                                            <p className="mt-1.5 h-4 text-[11px] text-carbon-500">
                                                {period === 'yearly' && t('billing.billedYearly').replace(':price', `$${price.yearly}`)}
                                            </p>
                                        </div>

                                        <ul className="mb-6 flex flex-1 flex-col gap-2.5 border-t border-carbon-100 pt-5 text-[13px]">
                                            {features(limits).map(f => (
                                                <li key={f} className="flex items-start gap-2 text-carbon-700">
                                                    <Check size={15} strokeWidth={2.5} className="mt-[1px] shrink-0 text-pulse-500" />
                                                    <span>{f}</span>
                                                </li>
                                            ))}
                                        </ul>

                                        <button
                                            onClick={() => setPendingPlan(planKey)}
                                            disabled={isCurrent || !!busy || !isAdmin}
                                            className={cn(
                                                'h-10 rounded-lg text-[13px] font-semibold transition disabled:opacity-60',
                                                isCurrent
                                                    ? 'cursor-default bg-pulse-500/10 text-pulse-600'
                                                    : isDowngrade
                                                        ? 'border border-carbon-200 text-carbon-600 hover:bg-carbon-50 hover:text-carbon-900'
                                                        : 'bg-carbon-900 text-carbon-0 hover:bg-carbon-800',
                                            )}
                                        >
                                            {isCurrent
                                                ? t('billing.current')
                                                : busy === planKey
                                                    ? t('billing.loadingShort')
                                                    : isDowngrade
                                                        ? t('billing.downgrade')
                                                        : t('billing.upgrade')}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>

                        {isAdmin && data.customer && <Invoices />}

                        {/* FAQ */}
                        <section className="rounded-2xl border border-carbon-200 bg-card p-6">
                            <h3 className="mb-4 text-body font-bold text-carbon-900">{t('billing.faq.title')}</h3>
                            <div className="grid gap-5 text-[13px] leading-relaxed text-carbon-500 sm:grid-cols-2">
                                <div>
                                    <p className="mb-1 font-semibold text-carbon-900">{t('billing.faq.q1')}</p>
                                    <p>{t('billing.faq.a1')}</p>
                                </div>
                                <div>
                                    <p className="mb-1 font-semibold text-carbon-900">{t('billing.faq.q2')}</p>
                                    <p>{t('billing.faq.a2')}</p>
                                </div>
                                <div>
                                    <p className="mb-1 font-semibold text-carbon-900">{t('billing.faq.q3')}</p>
                                    <p>{t('billing.faq.a3pay')}</p>
                                </div>
                                <div>
                                    <p className="mb-1 font-semibold text-carbon-900">{t('billing.faq.q4')}</p>
                                    <p><a href="/enterprise" className="font-medium text-pulse-600 hover:underline">{t('billing.faq.a4.link')}</a> {t('billing.faq.a4.before')}</p>
                                </div>
                            </div>
                        </section>
                    </>
                ) : null}
            </div>

            {/* Payment-gateway chooser — shown after a plan is selected. */}
            {pendingPlan && (
                <GatewayModal
                    plan={pendingPlan}
                    period={period}
                    priceLabel={(() => {
                        const p = data?.plans[pendingPlan];
                        if (!p) return '';
                        return period === 'yearly' ? `$${p.amount_yearly}/yr` : `$${p.amount_monthly}/mo`;
                    })()}
                    onClose={() => setPendingPlan(null)}
                    onChoose={chooseGateway}
                />
            )}
        </AppLayout>
    );
}

function GatewayModal({
    plan,
    period,
    priceLabel,
    onClose,
    onChoose,
}: {
    plan: string;
    period: Period;
    priceLabel: string;
    onClose: () => void;
    onChoose: (gateway: 'stripe' | 'paymob') => void;
}) {
    const { t } = useTranslation();
    const [allowed, setAllowed] = useState(false);
    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-carbon-950/50 p-4 backdrop-blur-sm"
            onClick={(e) => e.target === e.currentTarget && onClose()}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="gateway-title"
                className="relative w-full max-w-md rounded-2xl border border-carbon-200 bg-card p-6 shadow-modal"
            >
                <button
                    onClick={onClose}
                    aria-label={t('common.close')}
                    className="absolute end-4 top-4 grid size-8 place-items-center rounded-lg text-carbon-500 transition-colors hover:bg-carbon-100 hover:text-carbon-900"
                >
                    <X size={18} />
                </button>

                <h2 id="gateway-title" className="font-display text-lg font-bold text-carbon-900">{t('billing.gw.title')}</h2>
                <p className="mt-1 text-[13px] text-carbon-500">
                    <span className="font-semibold text-carbon-900">{plan}</span> · {period === 'yearly' ? t('billing.yearlyShort') : t('billing.monthlyShort')}
                    {priceLabel && <> · <span dir="ltr">{priceLabel}</span></>}
                </p>

                <Impact plan={plan} onKnown={setAllowed} />

                <div className="mt-5 flex flex-col gap-3">
                    <GatewayOption
                        title={t('billing.gw.stripe')}
                        subtitle={t('billing.gw.stripeSub')}
                        onClick={() => onChoose('stripe')}
                        disabled={!allowed}
                        icon={<CreditCard size={20} />}
                    />
                    <GatewayOption
                        title={t('billing.gw.paymob')}
                        subtitle={t('billing.gw.paymobSub')}
                        onClick={() => onChoose('paymob')}
                        disabled={!allowed}
                        icon={<Smartphone size={20} />}
                    />
                </div>

                <p className="mt-4 text-center text-[11px] text-carbon-500">{t('billing.gw.redirect')}</p>
            </div>
        </div>
    );
}

function GatewayOption({
    title,
    subtitle,
    icon,
    onClick,
    disabled,
}: {
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    onClick: () => void;
    disabled: boolean;
}) {
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            className="group flex w-full items-center gap-3.5 rounded-xl border border-carbon-200 bg-card px-4 py-3.5 text-start transition-all hover:border-carbon-300 hover:shadow-card disabled:pointer-events-none disabled:opacity-50"
        >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-pulse-500/10 text-pulse-600">
                {icon}
            </span>
            <span className="flex-1">
                <span className="block text-[14px] font-semibold text-carbon-900">{title}</span>
                <span className="block text-[12px] text-carbon-500">{subtitle}</span>
            </span>
            <ChevronRight size={16} className="shrink-0 text-carbon-400 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5" />
        </button>
    );
}

function UsageStat({ label, current, limit, fmt }: { label: string; current: number; limit: number; fmt: (v: number) => string }) {
    const unlimited = isUnlimited(limit);
    const pct       = unlimited ? 0 : Math.min(100, Math.round((current / Math.max(limit, 1)) * 100));
    const nearLimit = !unlimited && pct >= 80;
    return (
        <div>
            <div className="mb-2 flex items-baseline justify-between">
                <span className="text-[12px] text-carbon-500">{label}</span>
                <span className="text-[12px] font-semibold tabular-nums text-carbon-900">
                    {fmt(current)}
                    <span className="font-normal text-carbon-500"> / {unlimited ? '∞' : fmt(limit)}</span>
                </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-carbon-100">
                <div
                    className={cn('h-full rounded-full transition-all', nearLimit ? 'bg-error' : 'bg-carbon-900')}
                    style={{ width: unlimited ? '15%' : `${pct}%` }}
                />
            </div>
        </div>
    );
}
