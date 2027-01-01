'use client';

import { FormEventHandler, useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Head, sendOn, useForm, usePage } from '@/lib/inertia';
import AuthLayout from '@components/Brand/AuthLayout';
import CodeInput from '@components/Brand/CodeInput';
import InputField from '@components/Brand/InputField';
import PrimaryButton from '@components/Brand/PrimaryButton';
import { AuthAlert, AuthHeading, AuthLink, authLinkButtonCls } from '@components/Brand/authParts';
import { localize } from '@/modules/messages';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';

/** After the right password: a code from the phone, or a recovery code when the phone is lost. */
export default function TwoFactorChallenge() {
    const { t, lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const { flash, two_factor: waiting } = usePage<PageProps>().props;
    const next = useRouter();
    const [recovery, setRecovery] = useState(false);
    const { data, setData, post, processing, errors, clearErrors } = useForm({ code: '', recovery_code: '' });

    useEffect(() => {
        if (!waiting) sendOn(next, '/login');
    }, [waiting, next]);

    const submit: FormEventHandler = (e) => {
        e.preventDefault();
        void post('/two-factor');
    };
    const other = () => {
        setRecovery((r) => !r);
        setData('code', '');
        setData('recovery_code', '');
        clearErrors();
    };
    const error = errors.code && localize(errors.code, lang);
    const title = tr('Two-factor authentication', 'التحقق بخطوتين');

    return (
        <AuthLayout lit={processing ? 3 : 1 + Number(data.code.length === 6 || data.recovery_code !== '')}>
            <Head title={title} />
            <span className="mb-6 grid size-12 place-items-center rounded-2xl bg-carbon-100 text-carbon-700"><ShieldCheck size={22} /></span>
            <AuthHeading title={title} subtitle={recovery ? tr('Enter one of your emergency recovery codes.', 'اكتب أحد أكواد الاسترجاع.') : tr('Enter the code from your authenticator app.', 'اكتب الكود من تطبيق المصادقة.')} />
            <form onSubmit={submit} className="mt-8 space-y-4">
                {flash?.error && <AuthAlert tone="error">{localize(flash.error, lang)}</AuthAlert>}
                {recovery ? (
                    <InputField key="recovery" label={tr('Recovery code', 'كود الاسترجاع')} name="recovery_code" type="text" dir="ltr" autoComplete="off" autoFocus required value={data.recovery_code} onChange={(e) => setData('recovery_code', e.target.value)} error={error} />
                ) : (
                    <CodeInput key="code" label={tr('Code', 'الكود')} name="code" autoComplete="one-time-code" autoFocus required value={data.code} onChange={(v) => setData('code', v)} error={error} />
                )}
                <PrimaryButton type="submit" size="md" loading={processing} className="w-full">{tr('Verify', 'تحقق')}</PrimaryButton>
            </form>
            <div className="mt-8 flex flex-col items-center gap-3 text-body-sm">
                <button type="button" onClick={other} className={authLinkButtonCls}>{recovery ? tr('Use an authentication code', 'استخدام كود التطبيق') : tr('Use a recovery code', 'استخدام كود استرجاع')}</button>
                <AuthLink href="/login">{t('auth.backToSignIn')}</AuthLink>
            </div>
        </AuthLayout>
    );
}
