'use client';

import { useEffect, useState } from 'react';
import { Head, Link } from '@/lib/inertia';
import axios from 'axios';
import { ArrowLeft } from 'lucide-react';
import AppLayout from '@components/Layout/AppLayout';
import PostDetails from '@components/UI/PostDetails';
import { Post as PostType } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';

interface Props {
    id: string;
}

/**
 * Standalone page for one post — the target of the "post failed" email and
 * the notification bell (/posts/{id}). Shows the same details panel the
 * calendar opens when a post is clicked.
 */
export default function Post({ id }: Props) {
    const [post, setPost]     = useState<PostType | null>(null);
    const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
    const { t, isRtl } = useTranslation();

    useEffect(() => {
        setStatus('loading');
        axios.get(`/api/posts/${id}`)
            .then((res) => {
                setPost(res.data as PostType);
                setStatus('ready');
            })
            .catch((e) => setStatus(axios.isAxiosError(e) && e.response?.status === 404 ? 'missing' : 'error'));
    }, [id]);

    return (
        <AppLayout>
            <Head title={t('post.details')} />

            <div className="max-w-2xl mx-auto w-full py-6 space-y-4">
                <Link
                    href="/calendar"
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-carbon-500 hover:text-carbon-900 transition-colors"
                >
                    <ArrowLeft size={15} aria-hidden="true" className={isRtl ? '-scale-x-100' : undefined} /> {t('post.backToCalendar')}
                </Link>

                <div className="rounded-2xl border border-carbon-200 bg-card p-6">
                    <div className="mb-1 font-mono text-[11px] uppercase tracking-[1.2px] text-carbon-500">{t('page.eyebrow.content')}</div>
                    <h1 className="mb-5 font-display text-xl font-bold tracking-[-0.3px] text-carbon-900">{t('post.details')}</h1>

                    {status === 'loading' && <div className="h-40 animate-pulse rounded-xl bg-carbon-100" aria-label={t('post.loading')} />}

                    {status === 'missing' && (
                        <p className="text-sm text-carbon-500">{t('post.missing')}</p>
                    )}

                    {status === 'error' && (
                        <p className="text-sm text-error">{t('post.loadError')}</p>
                    )}

                    {status === 'ready' && post && <PostDetails post={post} refresh={false} />}
                </div>
            </div>
        </AppLayout>
    );
}
