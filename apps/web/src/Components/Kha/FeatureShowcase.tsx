import { ReactNode } from 'react';
import { Link } from '@/lib/inertia';
import { ArrowRight, CalendarDays, ImageIcon, LineChart, Plug, Sparkles, Users, type LucideIcon } from 'lucide-react';
import { IconTile, Section } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import SectionHeading from './SectionHeading';
import { Results, SketchBox, Ticket, Week } from './Sketch';

const ROWS: { key: string; icon: LucideIcon; visual: () => ReactNode }[] = [
    { key: 'planning',  icon: CalendarDays, visual: Week },
    { key: 'ai',        icon: Sparkles,     visual: Ticket },
    { key: 'analytics', icon: LineChart,    visual: Results },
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
                                <p className="mt-5 text-caption font-semibold text-brand">
                                    {t(`features.${row.key}.eyebrow`)}
                                </p>
                                <h3 className="mt-2 font-display text-[1.75rem] font-bold leading-tight tracking-[-0.6px] text-carbon-900">
                                    {t(`features.${row.key}.title`)}
                                </h3>
                                <p className="mt-4 max-w-[30rem] text-body-lg leading-relaxed text-carbon-500">
                                    {t(`features.${row.key}.body`)}
                                </p>
                                <Link
                                    href="/register"
                                    className="group mt-6 inline-flex items-center gap-2 text-body font-semibold text-carbon-900 transition-colors hover:text-brand"
                                >
                                    {t('kha.features.learn')}
                                    <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5" />
                                </Link>
                            </div>
                            <div className={cn(i % 2 === 1 && 'lg:order-1')}><div className="rounded-3xl border border-carbon-200 bg-card p-6 sm:p-8"><SketchBox><Visual /></SketchBox></div></div>
                        </div>
                    );
                })}
            </div>

            <h3 className="mt-24 text-start font-display text-h4 text-carbon-900">{t('kha.features.more')}</h3>
            <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-3">
                {GRID.map(f => (
                    <article
                        key={f.key}
                        className="rounded-2xl border border-carbon-200 bg-card p-6 text-start transition-colors hover:border-carbon-300"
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
