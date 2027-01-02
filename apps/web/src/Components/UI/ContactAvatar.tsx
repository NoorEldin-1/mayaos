import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/** Contact avatar: the platform photo when there is one, else the initial. */
export default function ContactAvatar({ name, avatar, className }: { name: string; avatar: string | null; className?: string }) {
    // Platform photo links expire (Instagram/Facebook CDN): fall back to the initial.
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [avatar]);

    return (
        <span className={cn('relative flex size-10 shrink-0 overflow-hidden rounded-full', className)}>
            {avatar && !failed ? (
                <img src={avatar} alt="" className="aspect-square size-full object-cover" onError={() => setFailed(true)} />
            ) : (
                <span className="flex size-full items-center justify-center rounded-full bg-muted text-carbon-700">
                    {(name.trim()[0] ?? '?').toUpperCase()}
                </span>
            )}
        </span>
    );
}
