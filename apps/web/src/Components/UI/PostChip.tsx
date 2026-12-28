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
}

export default function PostChip({ post, onClick }: Props) {
    const openModal = useModalStore((s) => s.open);
    const { t } = useTranslation();
    const time = post.published_at ? dayjs(post.published_at).format('HH:mm') : null;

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
                'flex w-full items-center gap-1.5 text-start text-xs px-2 py-1 rounded-md border truncate transition-opacity hover:opacity-80 cursor-pointer',
                POST_STATE_COLORS[post.state]
            )}
            title={post.content ?? t('post.noContent')}
        >
            <span aria-hidden className={clsx('size-1.5 shrink-0 rounded-full', POST_STATE_DOT[post.state])} />
            {time && <span className="shrink-0 font-medium tabular-nums opacity-80">{time}</span>}
            <span dir="auto" className="truncate">{post.content?.slice(0, 60) ?? t('post.draft')}</span>
        </button>
    );
}
