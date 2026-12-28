'use client';

import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container } from '@components/Landing/ui';
import { useTranslation } from '@hooks/useTranslation';

const RELEASES = [
    { id: 1, itemCount: 4 },
    { id: 2, itemCount: 4 },
    { id: 3, itemCount: 3 },
    { id: 4, itemCount: 3 },
    { id: 5, itemCount: 3 },
];

export default function News() {
    const { t } = useTranslation();
    return (
        <MarketingLayout title={t('news.head.title')} description={t('news.head.description')}>
            <MarketingHero
                eyebrow={t('news.hero.eyebrow')}
                title={t('news.hero.title')}
                subtitle={t('news.hero.subtitle')}
            />

            <Container size="sm" className="pb-24 pt-4">
                <ol className="relative flex flex-col gap-6 border-s border-carbon-200 ps-6 sm:ps-8">
                    {RELEASES.map((r, i) => (
                        <li key={r.id} className="relative">
                            <span
                                aria-hidden
                                className={`absolute -start-[31px] top-7 size-3 rounded-full ring-4 ring-card sm:-start-[39px] ${i === 0 ? 'bg-brand-gradient' : 'bg-carbon-300'}`}
                            />
                            <article className="rounded-2xl border border-carbon-200 bg-card p-6 text-start shadow-card sm:p-7">
                                <div className="flex flex-wrap items-center gap-3">
                                    <span className="rounded-full bg-brand-gradient px-2.5 py-0.5 font-mono text-caption font-semibold text-white" dir="ltr">
                                        v{t(`news.release.${r.id}.version`)}
                                    </span>
                                    <span className="text-caption text-carbon-500">{t(`news.release.${r.id}.date`)}</span>
                                </div>
                                <h2 className="mt-3 font-display text-h4 leading-tight text-carbon-900 sm:text-[22px]">{t(`news.release.${r.id}.title`)}</h2>
                                <ul className="mt-4 flex flex-col gap-2.5">
                                    {Array.from({ length: r.itemCount }, (_, i) => i + 1).map(idx => (
                                        <li key={idx} className="flex gap-3 text-body-sm leading-relaxed text-carbon-600">
                                            <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-pulse-500" />
                                            <span>{t(`news.release.${r.id}.i${idx}`)}</span>
                                        </li>
                                    ))}
                                </ul>
                            </article>
                        </li>
                    ))}
                </ol>
            </Container>
        </MarketingLayout>
    );
}
