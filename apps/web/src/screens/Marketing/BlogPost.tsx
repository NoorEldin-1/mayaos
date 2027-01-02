'use client';

import { Link } from '@/lib/inertia';
import { FileQuestion } from 'lucide-react';
import MarketingLayout from '@components/Landing/MarketingLayout';
import { Tag } from '@components/Landing/ui';
import { IconTile } from '@components/Marketing/primitives';
import { useTranslation } from '@hooks/useTranslation';

interface Props {
    id: number;
}

const POST_IDS = new Set([1, 2, 3, 4, 5, 6]);
const POST_MINUTES: Record<number, number> = { 1: 5, 2: 8, 3: 3, 4: 6, 5: 10, 6: 7 };

const BODY_KEYS: Record<number, string[]> = {
    1: ['p1', 'h1', 'p2', 'h2', 'p3', 'h3', 'p4', 'p5'],
    2: ['p1', 'h1', 'p2', 'h2', 'p3', 'p4'],
    3: ['p1', 'h1', 'p2', 'p3'],
    4: ['p1', 'h1', 'p2', 'p3'],
    5: ['p1', 'h1', 'p2', 'p3'],
    6: ['p1', 'h1', 'p2', 'h2', 'p3'],
};

export default function BlogPost({ id }: Props) {
    const { t } = useTranslation();
    const found = POST_IDS.has(id);

    if (!found) {
        return (
            <MarketingLayout
                title={t('blog.post.notFound.title')}
                description={t('blog.post.notFound.body')}
            >
                <section className="mx-auto flex max-w-[40rem] flex-col items-center px-5 py-24 text-center">
                    <IconTile icon={FileQuestion} accent="pulse" size="lg" />
                    <h1 className="mt-6 font-display text-3xl font-bold tracking-[-1px] text-carbon-900 sm:text-4xl">{t('blog.post.notFound.title')}</h1>
                    <p className="mt-4 mb-8 leading-relaxed text-carbon-500">{t('blog.post.notFound.body')}</p>
                    <Link href="/blog" className="inline-flex h-10 items-center rounded-full border border-carbon-200 bg-card px-5 text-body-sm font-semibold text-carbon-900 transition-colors hover:bg-carbon-50">
                        {t('blog.backToList')}
                    </Link>
                </section>
            </MarketingLayout>
        );
    }

    const title   = t(`blog.post.${id}.title`);
    const excerpt = t(`blog.post.${id}.excerpt`);
    const tag     = t(`blog.post.${id}.tag`);
    const date    = t(`blog.post.${id}.date`);
    const bodyKeys = BODY_KEYS[id] || [];

    return (
        <MarketingLayout title={title} description={excerpt}>
            <article className="mx-auto max-w-[max(45rem,48vw)] px-5 pb-24 pt-12 text-start lg:px-8">
                <Link href="/blog" className="mb-8 inline-flex items-center text-body-sm font-medium text-carbon-500 transition-colors hover:text-carbon-900">
                    {t('blog.backToList')}
                </Link>

                <div className="mb-5 flex flex-wrap items-center gap-3 text-caption text-carbon-500">
                    <Tag>{tag}</Tag>
                    <span>{t('blog.publishedOn')} {date}</span>
                    <span>· {POST_MINUTES[id]} {t('blog.minRead')}</span>
                </div>

                <h1 className="mb-6 text-balance font-display text-3xl font-bold leading-[1.1] tracking-[-1.2px] text-carbon-900 sm:text-4xl lg:text-5xl">
                    {title}
                </h1>

                <p className="mb-10 border-s-4 border-pulse-500/40 ps-5 text-body-lg leading-relaxed text-carbon-500">
                    {excerpt}
                </p>

                <div className="flex flex-col gap-5 text-[1rem] leading-[1.85] text-carbon-700">
                    {bodyKeys.map(k => {
                        const value = t(`blog.post.${id}.body.${k}`);
                        if (k.startsWith('h')) {
                            return (
                                <h2 key={k} className="mt-4 font-display text-xl font-bold leading-tight tracking-[-0.4px] text-carbon-900 sm:text-2xl">
                                    {value}
                                </h2>
                            );
                        }
                        return <p key={k}>{value}</p>;
                    })}
                </div>

                <div className="mt-14 border-t border-carbon-200 pt-8">
                    <Link href="/blog" className="inline-flex h-10 items-center rounded-full border border-carbon-200 bg-card px-5 text-body-sm font-semibold text-carbon-900 transition-colors hover:bg-carbon-50">
                        {t('blog.backToList')}
                    </Link>
                </div>
            </article>
        </MarketingLayout>
    );
}
