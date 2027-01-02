'use client';

import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Loader2 } from 'lucide-react';
import AuthLayout from '@components/Brand/AuthLayout';
import { AuthAlert, AuthHeading, AuthLink } from '@components/Brand/authParts';
import { useTranslation } from '@hooks/useTranslation';
import { Head, router } from '@/lib/inertia';

/** Opened from the link in the verification email. */
export default function ConfirmEmail({ id, hash }: { id: string; hash: string }) {
    const { t } = useTranslation();
    const [error, setError] = useState<string | null>(null);
    const sent = useRef(false);

    useEffect(() => {
        if (sent.current) return;
        sent.current = true;
        axios.post<{ redirect: string }>(`/api/auth/email/verify/${id}/${hash}${window.location.search}`)
            .then(r => router.visit(r.data.redirect))
            .catch(e => setError(e?.response?.data?.message ?? 'Error'));
    }, [id, hash]);

    return (
        <AuthLayout lit={error ? 1 : 3}>
            <Head title={t('auth.verify.title')} />
            <AuthHeading title={t('auth.verify.title')} />
            {error ? (
                <>
                    <AuthAlert tone="error" className="mt-6">{error}</AuthAlert>
                    <p className="mt-8 text-body-sm"><AuthLink href="/email/verify">{t('auth.verify.resend')}</AuthLink></p>
                </>
            ) : <Loader2 size={20} className="mt-6 animate-spin text-carbon-400" />}
        </AuthLayout>
    );
}
