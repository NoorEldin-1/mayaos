'use client';

import { signOut } from '@/lib/leave';
import { ReactNode, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LockKeyhole } from 'lucide-react';
import LockedSection from '@components/Layout/LockedSection';
import { afterSignIn, sendOn, usePage } from '@/lib/inertia';
import { sectionOfUrl } from '@/lib/sections';

/** The API enforces access; these only send people to the page that fits them. */
export function SignedIn({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
    const { props, url } = usePage();
    const next = useRouter();
    const { user } = props.auth;
    const verify = props.email_unverified && !/^\/(profile|email\/verify)/.test(url);
    const target = verify ? '/email/verify' : !user ? (url === '/dashboard' ? '/login' : `/login?intended=${encodeURIComponent(url)}`) : admin && !user.isSuperAdmin ? '/dashboard' : props.blocked && !props.seat_paused && !/^\/(billing|profile|admin|invitations)/.test(url) ? '/billing' : null;

    useEffect(() => {
        if (target) sendOn(next, target);
    }, [target, next]);
    if (target) return null;
    // Their own account stays open to them.
    if (props.seat_paused && !url.startsWith('/profile')) return <SeatPaused workspace={props.organization?.name ?? ''} />;
    const section = sectionOfUrl(url);
    const verdict = section ? props.sections?.[section] : undefined;
    if (section && verdict && verdict !== 'overflow_read_only') return <LockedSection section={section} verdict={verdict} />;
    return <>{children}</>;
}

function SeatPaused({ workspace }: { workspace: string }) {
    const ar = document.documentElement.lang === 'ar';
    return (
        <main className="grid min-h-screen place-items-center p-6 text-center">
            <div className="max-w-sm space-y-4">
                <span className="mx-auto grid size-12 place-items-center rounded-xl bg-carbon-100 text-carbon-500"><LockKeyhole size={22} /></span>
                <h1 className="text-xl font-bold">{ar ? 'مقعدك موقوف مؤقتًا' : 'Your seat is paused'}</h1>
                <p className="text-pretty text-body-sm text-carbon-600">{ar ? <>لا يمكنك فتح <bdi>{workspace}</bdi> حتى يعيد أحد المسؤولين تشغيل مقعدك. حسابك وبياناتك كما هي.</> : <>You cannot open <bdi>{workspace}</bdi> until an admin resumes your seat. Your account and your data are unchanged.</>}</p>
                <button type="button" onClick={() => void signOut(ar)} className="rounded-lg bg-carbon-900 px-4 py-2 text-body-sm font-semibold text-carbon-0">{ar ? 'تسجيل الخروج' : 'Sign out'}</button>
            </div>
        </main>
    );
}

export function GuestOnly({ children }: { children: ReactNode }) {
    const { user } = usePage().props.auth;
    const next = useRouter();

    useEffect(() => {
        if (user) sendOn(next, afterSignIn());
    }, [user, next]);
    return user ? null : <>{children}</>;
}
