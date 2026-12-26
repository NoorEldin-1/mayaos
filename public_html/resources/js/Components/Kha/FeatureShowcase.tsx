import { ReactElement } from 'react';
import { Link } from '@inertiajs/react';
import { ArrowRight, CalendarDays, Check, ImageIcon, LineChart, Plug, Sparkles, Users, type LucideIcon } from 'lucide-react';
import { IconTile, Section } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import SectionHeading from './SectionHeading';

const ROWS: { key: string; icon: LucideIcon; visual: () => ReactElement }[] = [
    { key: 'planning',  icon: CalendarDays, visual: PlanningVisual },
    { key: 'ai',        icon: Sparkles,     visual: AiVisual },
    { key: 'analytics', icon: LineChart,    visual: AnalyticsVisual },
];

const GRID: { key: string; icon: LucideIcon }[] = [
    { key: 'image', icon: ImageIcon },
    { key: 'org',   icon: Users },
    { key: 'plugs', icon: Plug },
];

export default function FeatureShowcase({ showHeading = true }: { showHeading?: boolean }) {
    const { t } = useTranslation();
    return (
        <Section id="features" className="scroll-mt-20">
            {showHeading && (
                <SectionHeading
                    eyebrow={t('kha.features.eyebrow')}
                    title={t('kha.features.title')}
                    subtitle={t('features.subtitle')}
                />
            )}

            <div className={cn('flex flex-col gap-20', showHeading && 'mt-16')}>
                {ROWS.map((row, i) => {
                    const Visual = row.visual;
                    return (
                        <div key={row.key} className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
                            <div className={cn('text-start', i % 2 === 1 && 'lg:order-2')}>
                                <IconTile icon={row.icon} accent={i === 1 ? 'mixed' : i === 2 ? 'blaze' : 'pulse'} />
                                <p className="mt-5 font-mono text-caption font-semibold uppercase tracking-[1.4px] text-pulse-600 dark:text-pulse-400">
                                    {t(`features.${row.key}.eyebrow`)}
                                </p>
                                <h3 className="mt-2 font-display text-[28px] font-bold leading-tight tracking-[-0.6px] text-carbon-900">
                                    {t(`features.${row.key}.title`)}
                                </h3>
                                <p className="mt-4 max-w-[480px] text-body-lg leading-relaxed text-carbon-500">
                                    {t(`features.${row.key}.body`)}
                                </p>
                                <Link
                                    href="/register"
                                    className="group mt-6 inline-flex items-center gap-2 text-body font-semibold text-carbon-900 transition-colors hover:text-pulse-600"
                                >
                                    {t('kha.features.learn')}
                                    <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5" />
                                </Link>
                            </div>
                            <div className={cn(i % 2 === 1 && 'lg:order-1')}><Visual /></div>
                        </div>
                    );
                })}
            </div>

            <h3 className="mt-24 text-start font-display text-h4 text-carbon-900">{t('kha.features.more')}</h3>
            <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-3">
                {GRID.map(f => (
                    <article
                        key={f.key}
                        className="rounded-2xl border border-carbon-200 bg-card p-6 text-start shadow-card transition-all hover:-translate-y-0.5 hover:border-carbon-300 hover:shadow-card-hover"
                    >
                        <IconTile icon={f.icon} accent="pulse" size="sm" />
                        <h4 className="mt-5 text-body-lg font-semibold text-carbon-900">{t(`features.${f.key}.title`)}</h4>
                        <p className="mt-2 text-body-sm leading-relaxed text-carbon-500">{t(`features.${f.key}.body`)}</p>
                    </article>
                ))}
            </div>
        </Section>
    );
}

/* ── decorative visuals (aria-hidden, no data) ── */

function Frame({ children }: { children: ReactElement | ReactElement[] }) {
    return (
        <div className="relative rounded-3xl border border-carbon-200 bg-gradient-to-br from-blaze-500/[0.08] via-transparent to-pulse-500/[0.10] p-6 sm:p-8" aria-hidden>
            {children}
        </div>
    );
}

function PlanningVisual() {
    const slots = ['09:00', '12:30', '18:00'];
    const colors = ['#1877F2', '#E1306C', '#0A66C2'];
    return (
        <Frame>
            <div className="rounded-2xl border border-carbon-200 bg-card p-5 shadow-card">
                {slots.map((time, i) => (
                    <div key={time} className="flex items-center gap-4 py-3 border-b last:border-b-0 border-carbon-200">
                        <span className="font-mono text-[12px] font-semibold text-carbon-500 w-12" dir="ltr">{time}</span>
                        <span className="w-1 h-10 rounded-full" style={{ background: colors[i] }} />
                        <div className="flex-1 flex flex-col gap-1.5">
                            <span className="h-2 rounded-full bg-carbon-200 w-[80%]" />
                            <span className="h-2 rounded-full bg-carbon-200 w-[55%]" />
                        </div>
                        <span className="w-6 h-6 rounded-full bg-success-bg text-success flex items-center justify-center"><Check size={12} strokeWidth={3} /></span>
                    </div>
                ))}
            </div>
        </Frame>
    );
}

function AiVisual() {
    return (
        <Frame>
            <div className="flex flex-col gap-3">
                <div className="rounded-2xl border border-carbon-200 bg-card p-4 shadow-card w-[78%] ms-auto">
                    <span className="block h-2 rounded-full bg-carbon-200 w-[90%]" />
                    <span className="block mt-2 h-2 rounded-full bg-carbon-200 w-[60%]" />
                </div>
                <div className="rounded-2xl border border-pulse-500/30 bg-card p-4 shadow-card w-[88%]">
                    <div className="flex items-center gap-2 mb-3">
                        <span className="w-7 h-7 rounded-lg bg-brand-gradient text-white flex items-center justify-center"><Sparkles size={14} /></span>
                        <span className="h-2 w-20 rounded-full bg-pulse-500/40" />
                    </div>
                    <span className="block h-2 rounded-full bg-carbon-200 w-full" />
                    <span className="block mt-2 h-2 rounded-full bg-carbon-200 w-[85%]" />
                    <div className="mt-4 grid grid-cols-3 gap-2">
                        <span className="aspect-square rounded-lg bg-gradient-to-br from-blaze-500/50 to-pulse-500/50" />
                        <span className="aspect-square rounded-lg bg-gradient-to-br from-pulse-500/50 to-blaze-500/30" />
                        <span className="aspect-square rounded-lg bg-gradient-to-br from-blaze-500/30 to-pulse-500/60" />
                    </div>
                </div>
            </div>
        </Frame>
    );
}

function AnalyticsVisual() {
    const points = '0,70 40,58 80,62 120,40 160,46 200,24 240,30 280,8';
    return (
        <Frame>
            <div className="rounded-2xl border border-carbon-200 bg-card p-5 shadow-card">
                <div className="grid grid-cols-3 gap-3 mb-5">
                    {['#F5921E', '#E81C8C', '#16A34A'].map(c => (
                        <div key={c} className="rounded-xl bg-carbon-50 p-3">
                            <span className="block w-8 h-1.5 rounded-full mb-2" style={{ background: c }} />
                            <span className="block h-3 w-12 rounded bg-carbon-200" />
                        </div>
                    ))}
                </div>
                <svg viewBox="0 0 280 80" className="w-full h-[120px]" preserveAspectRatio="none">
                    <defs>
                        <linearGradient id="kha-area" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0" stopColor="#E81C8C" stopOpacity="0.35" />
                            <stop offset="1" stopColor="#F5921E" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <polygon points={`0,80 ${points} 280,80`} fill="url(#kha-area)" />
                    <polyline points={points} fill="none" stroke="#E81C8C" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
            </div>
        </Frame>
    );
}
