'use client';

import { Head, useForm, usePage } from '@/lib/inertia';
import { FormEventHandler } from 'react';
import AuthLayout from '@components/Brand/AuthLayout';
import InputField from '@components/Brand/InputField';
import PrimaryButton from '@components/Brand/PrimaryButton';
import SocialButton from '@components/Brand/SocialButton';
import { AuthAlert, AuthHeading, AuthLink, OrDivider } from '@components/Brand/authParts';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';
import { BRAND } from '@/lib/brand';

interface LoginForm {
    email:    string;
    password: string;
    remember: boolean;
}

export default function Login() {
    const { t, isRtl } = useTranslation();
    const { flash } = usePage<PageProps>().props;
    const { data, setData, post, processing, errors } = useForm<LoginForm>({
        email: '',
        password: '',
        remember: false,
    });

    const submit: FormEventHandler = (e) => {
        e.preventDefault();
        post('/login');
    };

    return (
        <AuthLayout>
            <Head title={t('auth.signIn')} />

            <AuthHeading title={t('auth.welcomeBack')} brand={BRAND} subtitle={t('auth.signInSub')} />

            {flash?.success && <AuthAlert tone="success" className="mt-6">{flash.success}</AuthAlert>}

            <div className="mt-8 space-y-6">
                <SocialButton
                    provider="google"
                    onClick={() => (window.location.href = '/api/auth/social/google')}
                />
                <OrDivider label={t('auth.orEmail')} />
            </div>

            <form onSubmit={submit} className="mt-6 space-y-4">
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
                <InputField
                    label={t('auth.password')}
                    name="password"
                    type="password"
                    placeholder={t('auth.passwordPh')}
                    value={data.password}
                    onChange={e => setData('password', e.target.value)}
                    error={errors.password}
                    autoComplete="current-password"
                    required
                    action={
                        <AuthLink href="/forgot-password" className="text-caption font-medium">
                            {t('auth.forgotPassword')}{isRtl ? '؟' : '?'}
                        </AuthLink>
                    }
                />

                <label className="flex w-fit cursor-pointer select-none items-center gap-2 text-body-sm text-carbon-600">
                    <input
                        type="checkbox"
                        checked={data.remember}
                        onChange={e => setData('remember', e.target.checked)}
                        className="size-4 rounded border-carbon-300 accent-pulse-600"
                    />
                    {t('auth.remember')}
                </label>

                {flash?.error && <AuthAlert tone="error">{flash.error}</AuthAlert>}

                <PrimaryButton type="submit" size="md" loading={processing} className="mt-2 w-full">
                    {t('auth.signInBtn')}
                </PrimaryButton>
            </form>

            <p className="mt-8 text-center text-body-sm text-carbon-500">
                {t('auth.noAccount')}{' '}
                <AuthLink href="/register">{t('auth.signUp')}</AuthLink>
            </p>
        </AuthLayout>
    );
}
