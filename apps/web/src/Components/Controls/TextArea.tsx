'use client';

import { ComponentPropsWithoutRef, Ref, useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

type Props = ComponentPropsWithoutRef<'textarea'> & {
    ref?: Ref<HTMLTextAreaElement>;
    /** The least it shows, even when it is empty. */
    rows?: number;
    /** A message that is sent with Enter: it stops growing sooner, so what was said before stays in sight. */
    chat?: boolean;
};

/** Room to write: it grows with the words, so nothing typed goes out of sight, and scrolls only when it is very long. */
export function TextArea({ ref, rows = 3, chat, className, style, ...rest }: Props) {
    const own = useRef<HTMLTextAreaElement>(null);
    // Most browsers grow it by themselves (`write` in app.scss). The others are helped here.
    useLayoutEffect(() => {
        const box = own.current;
        if (!box || CSS.supports('field-sizing', 'content')) return;
        box.style.height = '0';
        box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
    }, [rest.value]);
    return (
        <textarea
            {...rest}
            ref={(box) => { own.current = box; if (typeof ref === 'function') ref(box); else if (ref) ref.current = box; }}
            rows={rows}
            className={cn('write scrollbar-custom', chat ? 'write-chat' : 'write-long', className)}
            style={{ minHeight: `calc(${rows} * 1lh + 1.25rem)`, ...style }}
        />
    );
}
