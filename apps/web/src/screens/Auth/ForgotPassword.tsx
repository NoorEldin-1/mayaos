'use client';

import { Head, useForm, usePage } from '@/lib/inertia';
import { FormEventHandler } from 'react';
import { KeyRound } from 'lucide-react';
import AuthLayout from '@components/Brand/AuthLayout';
import InputField from '@components/Brand/InputField';
import PrimaryButton from '@components/Brand/PrimaryButton';
import { AuthAlert, AuthHeading, AuthLink, isEmail } from '@components/Brand/authParts';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';

export default function ForgotPassword() {
    const { t } = useTranslation();
    const { flash } = usePage<PageProps>().props;
    const { data, setData, post, processing, errors } = useForm<{ email: string }>({
        email: '',
    });

    const submit: FormEventHandler = (e) => {
        e.preventDefault();
        post('/forgot-password');
    };

    return (
        <AuthLayout lit={flash?.success ? 3 : Number(isEmail(data.email)) + Number(processing)}>
            <Head title={t('auth.resetTitle')} />

            <span className="mb-6 grid size-12 place-items-center rounded-2xl bg-pulse-50 text-brand dark:bg-pulse-500/15 dark:text-pulse-400">
                <KeyRound size={22} />
            </span>
            <AuthHeading title={t('auth.resetTitle')} subtitle={t('auth.resetIntro')} />

            <form onSubmit={submit} className="mt-8 space-y-4">
                <InputField
                    label={t('auth.email')}
                    name="email"
                    type="email"
                    inputMode="email"
                    placeholder={t('auth.emailPlaceholder')}
                    value={data.email}
                    onChange={e => setData('email', e.target.value)}
                    error={errors.email}
                    autoComplete="email"
                    autoFocus
                    required
                />

                {flash?.success && <AuthAlert tone="success">{flash.success}</AuthAlert>}

                <PrimaryButton type="submit" size="md" loading={processing} className="mt-2 w-full">
                    {t('auth.resetSend')}
                </PrimaryButton>
            </form>

            <p className="mt-8 text-center text-body-sm">
                <AuthLink href="/login">{t('auth.backToSignIn')}</AuthLink>
            </p>
        </AuthLayout>
    );
}
