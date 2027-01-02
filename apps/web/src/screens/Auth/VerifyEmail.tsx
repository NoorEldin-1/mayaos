'use client';

import { signOut } from '@/lib/leave';
import { Head, useForm, usePage } from '@/lib/inertia';
import { FormEventHandler } from 'react';
import { ArrowLeft, ArrowRight, MailCheck } from 'lucide-react';
import AuthLayout from '@components/Brand/AuthLayout';
import PrimaryButton from '@components/Brand/PrimaryButton';
import { AuthAlert, AuthHeading, AuthLink, authLinkButtonCls, fmt } from '@components/Brand/authParts';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';

interface VerifyEmailProps {
    email: string;
}

export default function VerifyEmail({ email }: VerifyEmailProps) {
    const { t, isRtl, lang } = useTranslation();
    const { flash, email_unverified: blocked } = usePage<PageProps>().props;
    const { post, processing } = useForm({});

    const resend: FormEventHandler = (e) => {
        e.preventDefault();
        post('/email/verification-notification');
    };

    const logout = () => {
        void signOut(lang === 'ar');
    };

    const Arrow = isRtl ? ArrowLeft : ArrowRight;

    return (
        <AuthLayout lit={2}>
            <Head title={t('auth.verify.title')} />

            <span className="mb-6 grid size-12 place-items-center rounded-2xl bg-pulse-50 text-brand dark:bg-pulse-500/15 dark:text-pulse-400">
                <MailCheck size={22} />
            </span>
            <AuthHeading
                title={t('auth.verify.title')}
                subtitle={fmt(t('auth.verify.body'), {
                    email: <strong className="font-semibold text-carbon-900">{email}</strong>,
                })}
            />

            <form onSubmit={resend} className="mt-8 space-y-4">
                {flash?.success && <AuthAlert tone="success">{flash.success}</AuthAlert>}
                {flash?.error && <AuthAlert tone="error">{flash.error}</AuthAlert>}

                <PrimaryButton type="submit" size="md" loading={processing} className="w-full">
                    {t('auth.verify.resend')}
                </PrimaryButton>
            </form>

            <div className="mt-8 flex flex-col items-center gap-3 text-body-sm">
                <AuthLink href={blocked ? '/profile' : '/dashboard'} className="inline-flex items-center gap-1">
                    {blocked ? (lang === 'ar' ? 'تعديل عنوان البريد' : 'Correct the address') : t('auth.verify.skip')}
                    <Arrow size={14} />
                </AuthLink>
                <button type="button" onClick={logout} className={`${authLinkButtonCls} !text-carbon-500 hover:!text-carbon-900`}>
                    {t('auth.signOut')}
                </button>
            </div>
        </AuthLayout>
    );
}
