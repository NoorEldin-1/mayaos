'use client';

import { Link } from '@/lib/inertia';
import { Newspaper } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, Tag } from '@components/Landing/ui';
import { useTranslation } from '@hooks/useTranslation';

const POST_IDS = [1, 2, 3, 4, 5, 6] as const;
const POST_MINUTES: Record<number, number> = { 1: 5, 2: 8, 3: 3, 4: 6, 5: 10, 6: 7 };

export default function Blog() {
    const { t } = useTranslation();
    const [featuredId, ...restIds] = POST_IDS;

    return (
        <MarketingLayout title={t('blog.head.title')} description={t('blog.head.description')}>
            <MarketingHero
                eyebrow={t('blog.hero.eyebrow')}
                title={t('blog.hero.title')}
                subtitle={t('blog.hero.subtitle')}
            />

            {/* Featured post */}
            <Container className="max-w-5xl pb-8 pt-4">
                <Link
                    href={`/blog/${featuredId}`}
                    className="group block overflow-hidden rounded-2xl border border-carbon-200 bg-card shadow-card transition-all hover:border-carbon-300 hover:shadow-card-hover"
                >
                    <div className="grid md:grid-cols-2">
                        <div className="relative grid aspect-[16/10] place-items-center overflow-hidden bg-brand-gradient md:aspect-auto md:min-h-[280px]" aria-hidden>
                            <div className="absolute -end-10 -top-10 size-56 rounded-full bg-white/15 blur-2xl" />
                            <div className="absolute -bottom-16 -start-10 size-64 rounded-full bg-black/10 blur-2xl" />
                            <Newspaper size={56} strokeWidth={1.4} className="relative text-white/90" />
                        </div>
                        <div className="flex flex-col justify-center p-8 text-start">
                            <div className="mb-3 flex flex-wrap items-center gap-2 text-caption text-carbon-500">
                                <Tag>{t(`blog.post.${featuredId}.tag`)}</Tag>
                                <span>{t(`blog.post.${featuredId}.date`)}</span>
                                <span>· {POST_MINUTES[featuredId]} {t('blog.minRead')}</span>
                            </div>
                            <h2 className="font-display text-2xl font-bold leading-tight tracking-[-0.5px] text-carbon-900 transition-colors group-hover:text-pulse-600 sm:text-3xl">
                                {t(`blog.post.${featuredId}.title`)}
                            </h2>
                            <p className="mt-3 text-body-sm leading-relaxed text-carbon-500">{t(`blog.post.${featuredId}.excerpt`)}</p>
                            <span className="mt-5 inline-flex items-center gap-1 text-body-sm font-semibold text-carbon-900">
                                {t('blog.readArticle')}
                            </span>
                        </div>
                    </div>
                </Link>
            </Container>

            {/* Grid */}
            <Container className="max-w-5xl pb-24">
                <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                    {restIds.map(id => (
                        <Link
                            key={id}
                            href={`/blog/${id}`}
                            className="group flex flex-col rounded-2xl border border-carbon-200 bg-card p-5 text-start shadow-card transition-all hover:-translate-y-0.5 hover:border-carbon-300 hover:shadow-card-hover"
                        >
                            <div className="mb-3 flex items-center gap-2 text-caption text-carbon-500">
                                <Tag>{t(`blog.post.${id}.tag`)}</Tag>
                                <span>{POST_MINUTES[id]} {t('blog.min')}</span>
                            </div>
                            <h3 className="text-body-lg font-semibold leading-snug text-carbon-900 transition-colors group-hover:text-pulse-600">
                                {t(`blog.post.${id}.title`)}
                            </h3>
                            <p className="mt-2 flex-1 text-body-sm leading-relaxed text-carbon-500">{t(`blog.post.${id}.excerpt`)}</p>
                            <p className="mt-4 text-caption text-carbon-400">{t(`blog.post.${id}.date`)}</p>
                        </Link>
                    ))}
                </div>
            </Container>
        </MarketingLayout>
    );
}
