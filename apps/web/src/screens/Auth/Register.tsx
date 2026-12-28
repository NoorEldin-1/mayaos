'use client';

import { Head, useForm, usePage } from '@/lib/inertia';
import { FormEventHandler, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Mail } from 'lucide-react';
import AuthLayout from '@components/Brand/AuthLayout';
import InputField from '@components/Brand/InputField';
import PrimaryButton from '@components/Brand/PrimaryButton';
import SocialButton from '@components/Brand/SocialButton';
import { AuthAlert, AuthHeading, AuthLink, OrDivider, authLinkButtonCls } from '@components/Brand/authParts';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';
import { useThemeStore } from '@stores/useThemeStore';
import { BRAND } from '@/lib/brand';

interface RegisterForm {
    email: string;
    code:  string;
    theme: 'light' | 'dark';
}

const RESEND_COOLDOWN = 60;

export default function Register() {
    const { t, isRtl } = useTranslation();
    const { flash } = usePage<PageProps>().props;
    const theme = useThemeStore(s => s.theme);
    const [step, setStep] = useState<'email' | 'code'>('email');
    const [cooldown, setCooldown] = useState(0);
    const { data, setData, post, processing, errors, clearErrors } = useForm<RegisterForm>({
        email: '',
        code: '',
        theme,
    });

    // The OTP email is rendered in the same theme the user is viewing the
    // site in, so keep the form field in sync if they toggle it.
    useEffect(() => {
        setData('theme', theme);
    }, [theme]);

    useEffect(() => {
        if (cooldown <= 0) return;
        const timer = setTimeout(() => setCooldown(c => c - 1), 1000);
        return () => clearTimeout(timer);
    }, [cooldown]);

    const sendCode = () => {
        post('/register/otp', {
            preserveScroll: true,
            onSuccess: () => {
                setStep('code');
                setCooldown(RESEND_COOLDOWN);
            },
        });
    };

    const submit: FormEventHandler = (e) => {
        e.preventDefault();
        if (step === 'email') {
            sendCode();
        } else {
            post('/register');
        }
    };

    const Back = isRtl ? ArrowRight : ArrowLeft;

    return (
        <AuthLayout>
            <Head title={t('auth.signUp')} />

            {step === 'email' ? (
                <>
                    <AuthHeading title={t('auth.joinTitle')} brand={BRAND} subtitle={t('auth.joinSub')} />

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

                        <p className="text-caption leading-relaxed text-carbon-500">
                            {t('auth.byRegister')}{' '}
                            <AuthLink href="/terms-of-service" className="font-medium">{t('auth.terms')}</AuthLink>{' '}
                            {t('auth.and')}{' '}
                            <AuthLink href="/privacy-policy" className="font-medium">{t('auth.privacy')}</AuthLink>
                        </p>

                        {flash?.error && <AuthAlert tone="error">{flash.error}</AuthAlert>}

                        <PrimaryButton type="submit" size="md" loading={processing} className="mt-2 w-full">
                            {t('auth.otpSendBtn')}
                        </PrimaryButton>
                    </form>

                    <p className="mt-8 text-center text-body-sm text-carbon-500">
                        {t('auth.hasAccount')}{' '}
                        <AuthLink href="/login">{t('auth.signIn')}</AuthLink>
                    </p>
                </>
            ) : (
                <>
                    <span className="mb-6 grid size-12 place-items-center rounded-2xl bg-pulse-50 text-pulse-600 dark:bg-pulse-500/15 dark:text-pulse-400">
                        <Mail size={22} />
                    </span>
                    <AuthHeading
                        title={t('auth.otpCode')}
                        subtitle={<>{t('auth.otpSentTo')} <span className="font-semibold text-carbon-900">{data.email}</span></>}
                    />

                    <form onSubmit={submit} className="mt-8 space-y-4">
                        <InputField
                            label={t('auth.otpCode')}
                            name="code"
                            type="text"
                            inputMode="numeric"
                            placeholder={t('auth.otpCodePh')}
                            value={data.code}
                            onChange={e => setData('code', e.target.value.replace(/\D/g, '').slice(0, 6))}
                            error={errors.code || errors.email}
                            autoComplete="one-time-code"
                            maxLength={6}
                            autoFocus
                            required
                            className="[&_input]:text-center [&_input]:font-mono [&_input]:text-lg [&_input]:tracking-[0.5em] [&_input::placeholder]:font-sans [&_input::placeholder]:text-body-sm [&_input::placeholder]:tracking-normal"
                        />

                        {flash?.error && <AuthAlert tone="error">{flash.error}</AuthAlert>}

                        <PrimaryButton type="submit" size="md" loading={processing} className="mt-2 w-full">
                            {t('auth.otpVerifyBtn')}
                        </PrimaryButton>
                    </form>

                    <div className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-body-sm text-carbon-500">
                        {cooldown > 0 ? (
                            <span className="tabular-nums">{t('auth.otpResendIn')} {cooldown}s</span>
                        ) : (
                            <button type="button" onClick={sendCode} disabled={processing} className={authLinkButtonCls}>
                                {t('auth.otpResend')}
                            </button>
                        )}
                        <span aria-hidden className="text-carbon-300">·</span>
                        <button
                            type="button"
                            onClick={() => {
                                setStep('email');
                                setData('code', '');
                                clearErrors();
                            }}
                            className={`${authLinkButtonCls} inline-flex items-center gap-1`}
                        >
                            <Back size={14} />
                            {t('auth.otpChangeEmail')}
                        </button>
                    </div>
                </>
            )}
        </AuthLayout>
    );
}
