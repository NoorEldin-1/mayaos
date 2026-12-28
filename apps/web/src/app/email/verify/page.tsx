'use client';

import { SignedIn } from '@/lib/guards';
import { usePage } from '@/lib/inertia';
import VerifyEmail from '@/screens/Auth/VerifyEmail';

export default function Page() {
    return <SignedIn><VerifyEmail email={usePage().props.auth.user?.email ?? ''} /></SignedIn>;
}
