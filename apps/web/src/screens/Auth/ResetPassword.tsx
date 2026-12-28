'use client';

import { Head, useForm } from '@/lib/inertia';
import { FormEventHandler } from 'react';
import { LockKeyhole } from 'lucide-react';
import AuthLayout from '@components/Brand/AuthLayout';
import InputField from '@components/Brand/InputField';
import PrimaryButton from '@components/Brand/PrimaryButton';
import { AuthHeading, AuthLink } from '@components/Brand/authParts';
import { useTranslation } from '@hooks/useTranslation';

interface Props {
    token: string;
    email?: string;
}

interface ResetForm {
    token:                 string;
    email:                 string;
    password:              string;
    password_confirmation: string;
}

export default function ResetPassword({ token, email = '' }: Props) {
    const { t } = useTranslation();
    const { data, setData, post, processing, errors } = useForm<ResetForm>({
        token,
        email,
        password: '',
        password_confirmation: '',
    });

    const submit: FormEventHandler = (e) => {
        e.preventDefault();
        post('/reset-password');
    };

    return (
        <AuthLayout>
            <Head title={t('auth.setNewPasswordHead')} />

            <span className="mb-6 grid size-12 place-items-center rounded-2xl bg-pulse-50 text-pulse-600 dark:bg-pulse-500/15 dark:text-pulse-400">
                <LockKeyhole size={22} />
            </span>
            <AuthHeading title={t('auth.newPassword')} subtitle={t('auth.newPasswordIntro')} />

            <form onSubmit={submit} className="mt-8 space-y-4">
                <InputField
                    label={t('auth.email')}
                    name="email"
                    type="email"
                    placeholder={t('auth.emailPlaceholder')}
                    value={data.email}
                    onChange={e => setData('email', e.target.value)}
                    error={errors.email}
                    autoComplete="email"
                    required
                />
                <InputField
                    label={t('auth.newPasswordLabel')}
                    name="password"
                    type="password"
                    placeholder={t('auth.newPasswordPh')}
                    value={data.password}
                    onChange={e => setData('password', e.target.value)}
                    error={errors.password}
                    autoComplete="new-password"
                    minLength={8}
                    required
                    autoFocus
                />
                <InputField
                    label={t('auth.confirmPassword')}
                    name="password_confirmation"
                    type="password"
                    placeholder={t('auth.confirmPasswordPh')}
                    value={data.password_confirmation}
                    onChange={e => setData('password_confirmation', e.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    required
                />

                <PrimaryButton type="submit" size="md" loading={processing} className="mt-2 w-full">
                    {t('auth.setNewPassword')}
                </PrimaryButton>
            </form>

            <p className="mt-8 text-center text-body-sm">
                <AuthLink href="/login">{t('auth.backToSignIn')}</AuthLink>
            </p>
        </AuthLayout>
    );
}
