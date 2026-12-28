import { useEffect, useState } from 'react';
import axios from 'axios';
import clsx from 'clsx';
import { Post } from '@/Types';
import { POST_STATE_COLORS } from './postState';
import { useTranslation } from '@hooks/useTranslation';
import { formatDate } from '@/i18n/dates';

interface Props {
    post: Post;
    /** Re-fetch the post on mount. Off when the caller just loaded it. */
    refresh?: boolean;
}

const VIDEO_EXTS = ['mp4', 'mov', 'm4v', 'webm', 'avi'];
const AUDIO_EXTS = ['mp3', 'm4a', 'ogg', 'wav', 'aac'];

const extOf = (url: string) =>
    (url.split('?')[0].split('#')[0].split('.').pop() ?? '').toLowerCase();

/**
 * Read-only details for one post: where it goes, when, its state, full text,
 * attached media, the failure reason, and a link to the live post.
 *
 * Renders the post it is given immediately, then refreshes it from the API so
 * the state is current (a post scheduled a minute ago may have published since
 * the calendar loaded).
 */
export default function PostDetails({ post: initial, refresh = true }: Props) {
    const [post, setPost]           = useState<Post>(initial);
    const [providers, setProviders] = useState<Record<string, string>>({});
    const { t, lang } = useTranslation();

    useEffect(() => {
        if (refresh) {
            axios.get(`/api/posts/${initial.id}`)
                .then((res) => setPost(res.data as Post))
                .catch(() => { /* keep showing the calendar's copy */ });
        }

        axios.get('/api/integrations/providers')
            .then((res) => setProviders(Object.fromEntries(
                (res.data as { identifier: string; name: string }[]).map((p) => [p.identifier, p.name]),
            )))
            .catch(() => { /* fall back to the raw identifier */ });
    }, [initial.id, refresh]);

    const integration = post.integration;
    const platform    = integration ? (providers[integration.identifier] ?? integration.identifier) : null;
    const media       = post.image ?? [];

    return (
        <div className="space-y-5 text-sm">
            {/* Channel + state */}
            <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                    {integration?.profile_picture ? (
                        <img src={integration.profile_picture} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                    ) : (
                        <div className="w-10 h-10 rounded-full bg-carbon-200 shrink-0" />
                    )}
                    <div className="min-w-0">
                        <p className="font-semibold text-carbon-900 truncate">
                            {integration?.name ?? t('post.channelRemoved')}
                        </p>
                        {integration && (
                            <p className="text-xs text-carbon-500 truncate">
                                @{integration.username}{platform && ` · ${platform}`}
                            </p>
                        )}
                    </div>
                </div>
                <span className={clsx('shrink-0 text-xs font-medium px-2.5 py-1 rounded-full border', POST_STATE_COLORS[post.state])}>
                    {t(`post.state.${post.state}`)}
                </span>
            </div>

            {/* When */}
            <div>
                <p className="text-xs text-carbon-500">{t(`post.when.${post.state}`)}</p>
                <p className="text-carbon-900">
                    {post.published_at
                        ? formatDate(post.published_at, lang, 'dddd, D MMM YYYY · HH:mm', 'dddd، D MMMM YYYY · HH:mm')
                        : t('post.noDate')}
                </p>
            </div>

            {/* Failure reason */}
            {post.state === 'ERROR' && post.error && (
                <div className="rounded-lg border border-error-border bg-error-bg p-3">
                    <p className="text-xs font-medium text-error mb-1">{t('post.whyFailed')}</p>
                    <p dir="auto" className="text-carbon-900 break-words [overflow-wrap:anywhere]">{post.error}</p>
                </div>
            )}

            {/* Content */}
            <div>
                <p className="text-xs text-carbon-500 mb-1">{t('post.content')}</p>
                {post.content?.trim() ? (
                    <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-carbon-900 leading-relaxed">
                        {post.content}
                    </p>
                ) : (
                    <p className="text-carbon-500 italic">{t('post.noText')}</p>
                )}
            </div>

            {/* Media */}
            {media.length > 0 && (
                <div>
                    <p className="text-xs text-carbon-500 mb-1">{t('post.media')} ({media.length})</p>
                    <div className="grid grid-cols-2 gap-2">
                        {media.map((m) => {
                            const ext = extOf(m.url);
                            return (
                                <div key={m.id ?? m.url} className="rounded-lg overflow-hidden border border-carbon-200 bg-carbon-50">
                                    {VIDEO_EXTS.includes(ext) ? (
                                        <video src={m.url} controls preload="metadata" className="w-full max-h-64 object-contain bg-black" />
                                    ) : AUDIO_EXTS.includes(ext) ? (
                                        <audio src={m.url} controls className="w-full p-2" />
                                    ) : (
                                        <a href={m.url} target="_blank" rel="noopener noreferrer">
                                            <img src={m.url} alt="" className="w-full max-h-64 object-contain" />
                                        </a>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Tags */}
            {(post.tags?.length ?? 0) > 0 && (
                <div className="flex flex-wrap gap-1.5">
                    {post.tags!.map((t) => (
                        <span
                            key={t.id}
                            className="text-xs px-2 py-0.5 rounded-full border border-carbon-200 text-carbon-900"
                            style={t.color ? { borderColor: t.color, color: t.color } : undefined}
                        >
                            {t.name}
                        </span>
                    ))}
                </div>
            )}

            {/* Live post link */}
            {post.release_url && (
                <a
                    href={post.release_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-pulse-600 font-medium border-b border-current leading-tight hover:opacity-80"
                >
                    {platform ? t('post.viewLiveOn').replace('{platform}', platform) : t('post.viewLive')}
                    <span aria-hidden="true">↗</span>
                </a>
            )}
        </div>
    );
}
