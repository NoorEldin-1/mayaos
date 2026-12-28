import { ArrowDown, Check, Sparkles } from 'lucide-react';
import { GradientText, MarketingButton } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';

/** Landing hero: status pill, display title with a gradient accent, CTAs, trust points and a metrics strip. */
export default function HeroSplit() {
    const { t } = useTranslation();
    return (
        <section className="relative overflow-hidden">
            <div aria-hidden className="pointer-events-none absolute -top-32 start-1/2 size-[640px] -translate-x-1/2 rounded-full bg-brand-gradient-tint blur-3xl rtl:translate-x-1/2" />
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_-10%,rgba(232,28,140,0.06),transparent_55%)]" />

            <div className="relative mx-auto w-full max-w-6xl px-5 pb-16 pt-14 text-center sm:pt-20 lg:px-8">
                <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-carbon-200 bg-card/70 px-3.5 py-1.5 backdrop-blur">
                    <span className="relative flex size-2">
                        <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" />
                        <span className="relative inline-flex size-2 rounded-full bg-success" />
                    </span>
                    <span className="text-body-sm font-medium text-carbon-600">{t('kha.hero.eyebrow')}</span>
                </div>

                <h1 className="mx-auto mt-6 max-w-4xl text-balance font-display text-4xl font-bold leading-[1.06] tracking-[-1.8px] text-carbon-900 sm:text-6xl lg:text-[72px]">
                    {t('kha.hero.title.1')}{' '}
                    <GradientText italic>{t('kha.hero.title.2')}</GradientText>
                </h1>
                <p className="mx-auto mt-5 max-w-2xl text-body-lg leading-relaxed text-carbon-500">
                    {t('kha.hero.subtitle')}
                </p>

                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                    <MarketingButton href="/register" size="lg" icon={<Sparkles size={18} />}>
                        {t('kha.hero.cta')}
                    </MarketingButton>
                    <MarketingButton href="#how" size="lg" variant="outline" icon={<ArrowDown size={16} />}>
                        {t('kha.hero.secondary')}
                    </MarketingButton>
                </div>

                <ul className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-body-sm text-carbon-500">
                    {[1, 2, 3].map(i => (
                        <li key={i} className="inline-flex items-center gap-1.5">
                            <Check size={15} className="text-success" strokeWidth={2.4} />
                            {t(`kha.hero.point.${i}`)}
                        </li>
                    ))}
                </ul>

                {/* metrics strip */}
                <div className="mx-auto mt-12 max-w-3xl overflow-hidden rounded-2xl border border-carbon-200 bg-card shadow-card">
                    <dl className="grid grid-cols-2 sm:grid-cols-4">
                        {[1, 2, 3, 4].map(i => (
                            <div
                                key={i}
                                className="border-carbon-200 px-4 py-5 [&:nth-child(-n+2)]:border-b sm:[&:nth-child(-n+2)]:border-b-0 [&:nth-child(odd)]:border-e sm:border-e sm:last:border-e-0"
                            >
                                <dt className="sr-only">{t(`kha.stats.${i}.label`)}</dt>
                                <dd className="font-display text-2xl font-bold tabular-nums" dir="ltr">
                                    <GradientText>{t(`kha.stats.${i}.value`)}</GradientText>
                                </dd>
                                <dd aria-hidden className="mt-0.5 text-caption text-carbon-500">{t(`kha.stats.${i}.label`)}</dd>
                            </div>
                        ))}
                    </dl>
                </div>
            </div>
        </section>
    );
}

const WEEK = [
    { date: 12, posts: ['#1877F2'] },
    { date: 13, posts: ['#E1306C', '#0A66C2'] },
    { date: 14, posts: [] },
    { date: 15, posts: ['#475569', '#E1306C'] },
    { date: 16, posts: ['#FF0000'] },
    { date: 17, posts: ['#0A66C2', '#1877F2', '#475569'] },
    { date: 18, posts: ['#E1306C'] },
];

const BARS = [34, 48, 40, 62, 55, 72, 66, 88];

/** Decorative product preview: pure markup, no data. */
export function ProductMockup() {
    const { t } = useTranslation();
    const scheduled = WEEK.reduce((n, d) => n + d.posts.length, 0);

    return (
        <section id="preview" className="mx-auto w-full max-w-6xl px-5 pb-20 lg:px-8" aria-hidden>
            <div className="relative mx-auto max-w-5xl">
                <div className="pointer-events-none absolute -inset-x-6 -bottom-6 top-10 rounded-[32px] bg-brand-gradient-tint blur-2xl" />
                <div className="relative overflow-hidden rounded-2xl border border-carbon-200 bg-card shadow-modal">
                    {/* window chrome */}
                    <div className="flex items-center gap-3 border-b border-carbon-200 bg-carbon-50 px-4 py-3">
                        <div className="flex items-center gap-1.5" dir="ltr">
                            <span className="size-2.5 rounded-full bg-[#f87171]" />
                            <span className="size-2.5 rounded-full bg-[#fbbf24]" />
                            <span className="size-2.5 rounded-full bg-[#34d399]" />
                        </div>
                        <span className="mx-auto h-6 w-full max-w-xs rounded-md border border-carbon-200 bg-card" />
                        <span className="w-12" />
                    </div>

                    <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[1.6fr_1fr]">
                        <div className="flex flex-col rounded-xl border border-carbon-200 p-4 text-start">
                            <div className="mb-4 flex items-center justify-between gap-3">
                                <span className="font-display text-body font-bold text-carbon-900">{t('kha.mock.week')}</span>
                                <span className="rounded-full border border-pulse-200 bg-pulse-50 px-2.5 py-1 text-caption font-semibold text-pulse-600 dark:border-pulse-500/30 dark:bg-pulse-500/15 dark:text-pulse-400">
                                    {scheduled} {t('kha.mock.scheduled')}
                                </span>
                            </div>
                            <div className="grid flex-1 grid-cols-7 gap-2">
                                {WEEK.map(day => (
                                    <div key={day.date} className="flex min-h-[132px] flex-col gap-1.5 rounded-lg border border-carbon-200 bg-carbon-50 p-2">
                                        <span className="font-mono text-[11px] font-semibold text-carbon-500">{day.date}</span>
                                        {day.posts.map((c, i) => (
                                            <span key={i} className="h-[18px] rounded-md opacity-90" style={{ background: c }} />
                                        ))}
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
                            <div className="rounded-xl border border-carbon-200 bg-gradient-to-br from-blaze-500/[0.07] to-pulse-500/[0.09] p-4 text-start">
                                <div className="flex items-center gap-2 text-body-sm font-semibold text-carbon-900">
                                    <span className="grid size-7 place-items-center rounded-lg bg-brand-gradient text-white">
                                        <Sparkles size={14} />
                                    </span>
                                    {t('kha.mock.aiTitle')}
                                </div>
                                <p className="mt-3 text-caption leading-relaxed text-carbon-500">{t('kha.mock.aiText')}</p>
                                <div className="mt-3 flex gap-1.5">
                                    <span className="h-1.5 w-10 rounded-full bg-blaze-500/60" />
                                    <span className="h-1.5 w-6 rounded-full bg-pulse-500/60" />
                                    <span className="h-1.5 w-14 rounded-full bg-carbon-200" />
                                </div>
                            </div>

                            <div className="rounded-xl border border-carbon-200 p-4 text-start">
                                <div className="flex items-center justify-between text-body-sm font-semibold text-carbon-900">
                                    {t('kha.mock.reach')}
                                    <span className="text-caption font-semibold text-success">{t('kha.mock.growth')}</span>
                                </div>
                                <div className="mt-3 flex h-[64px] items-end gap-1.5">
                                    {BARS.map((h, i) => (
                                        <span
                                            key={i}
                                            className="flex-1 rounded-t bg-gradient-to-t from-blaze-500 to-pulse-500"
                                            style={{ height: `${h}%`, opacity: 0.45 + i * 0.07 }}
                                        />
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
