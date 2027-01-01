import type { MouseEvent } from 'react';
import dayjs from 'dayjs';
import { Post } from '@/Types';
import clsx from 'clsx';
import { useModalStore } from '@stores/useModalStore';
import PostDetails from './PostDetails';
import { POST_STATE_COLORS, POST_STATE_DOT } from './postState';
import { useTranslation } from '@hooks/useTranslation';

interface Props {
    post: Post;
    /** Override the default action (opening the post's details). */
    onClick?: () => void;
    /** With its picture, where there is room for one. */
    big?: boolean;
}

export default function PostChip({ post, onClick, big }: Props) {
    const openModal = useModalStore((s) => s.open);
    const { t } = useTranslation();
    const time = post.published_at ? dayjs(post.published_at).format('HH:mm') : null;

    const first = post.image?.[0]?.url;
    const picture = first && !/\.(mp4|mov|webm)$/i.test(first) ? first : null;

    const handleClick = (e: MouseEvent) => {
        // Chips sit inside calendar cells whose own click opens the composer
        // for that day — a click on a post must only open the post.
        e.stopPropagation();

        if (onClick) onClick();
        else openModal(t('post.details'), <PostDetails post={post} />);
    };

    return (
        <button
            type="button"
            onClick={handleClick}
            className={clsx(
                'w-full items-center gap-1.5 text-start text-xs border truncate transition-opacity hover:opacity-80 cursor-pointer',
                big ? 'block overflow-hidden rounded-xl' : 'flex px-2 py-1 rounded-md',
                POST_STATE_COLORS[post.state]
            )}
            title={post.content ?? t('post.noContent')}
        >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {picture && <img src={picture} alt="" loading="lazy" className={big ? 'aspect-[16/10] w-full object-cover' : 'size-5 shrink-0 rounded object-cover'} />}
            <span className={big ? 'flex items-center gap-1.5 px-2.5 py-2' : 'contents'}>
                <span aria-hidden className={clsx('size-1.5 shrink-0 rounded-full', POST_STATE_DOT[post.state])} />
                {time && <span className="shrink-0 font-medium tabular-nums opacity-80">{time}</span>}
                <span dir="auto" className="truncate">{post.content?.slice(0, 60) ?? t('post.draft')}</span>
            </span>
        </button>
    );
}
