'use client';

import { ReactNode, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { afterSignIn, usePage } from '@/lib/inertia';

/** The API enforces access; these only send people to the page that fits them. */
export function SignedIn({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
    const { props, url } = usePage();
    const next = useRouter();
    const { user } = props.auth;
    const target = !user ? (url === '/dashboard' ? '/login' : `/login?intended=${encodeURIComponent(url)}`) : admin && !user.isSuperAdmin ? '/dashboard' : null;

    useEffect(() => {
        if (target) next.replace(target);
    }, [target, next]);
    return target ? null : <>{children}</>;
}

export function GuestOnly({ children }: { children: ReactNode }) {
    const { user } = usePage().props.auth;
    const next = useRouter();

    useEffect(() => {
        if (user) next.replace(afterSignIn());
    }, [user, next]);
    return user ? null : <>{children}</>;
}
