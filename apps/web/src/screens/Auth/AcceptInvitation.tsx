'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Head, usePage, router } from '@/lib/inertia';
import axios from 'axios';
import { Loader2, Users } from 'lucide-react';
import AuthLayout from '@components/Brand/AuthLayout';
import InputField from '@components/Brand/InputField';
import PasswordRules from '@components/Brand/PasswordRules';
import PrimaryButton from '@components/Brand/PrimaryButton';
import { AuthAlert, AuthHeading, fmt } from '@components/Brand/authParts';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';
import { fieldErrors, messageOf } from '@/modules/messages';
import { ROLES } from '@/modules/team';

interface InvitationProps {
    token: string;
}

interface InvitationDetails {
    email:        string;
    role:         string;
    organization: { id: string; name: string };
    inviter:      { name: string; email: string } | null;
    expires_at:   string;
    existing_user: boolean;
}

export default function AcceptInvitation({ token }: InvitationProps) {
    const { t, lang } = useTranslation();
    const { auth } = usePage<PageProps>().props;
    const [invite, setInvite]   = useState<InvitationDetails | null>(null);
    const [error, setError]     = useState<string | null>(null);
    const [working, setWorking] = useState(false);

    useEffect(() => {
        axios.get<InvitationDetails>(`/api/public/invitations/${token}`)
            .then(r => setInvite(r.data))
            .catch(e => setError(e?.response?.data?.message ?? t('invite.invalid')));
    }, [token]);

    const accept = () => {
        setWorking(true);
        setError(null);
        axios.post(`/api/invitations/${token}/accept`)
            .then(() => router.visit('/dashboard'))
            .catch(e => {
                setError(e?.response?.data?.message ?? t('invite.failed'));
                setWorking(false);
            });
    };

    const strong = (v: string) => <strong className="font-semibold text-carbon-900">{v}</strong>;

    return (
        <AuthLayout lit={working ? 3 : invite ? 2 : 1}>
            <Head title={t('invite.head')} />

            <span className="mb-6 grid size-12 place-items-center rounded-2xl border border-carbon-200 bg-card text-brand">
                <Users size={22} />
            </span>
            <AuthHeading title={fmt(t('invite.join'), { org: invite?.organization?.name ?? t('invite.team') })} />

            {error && <AuthAlert tone="error" className="mt-6">{error}</AuthAlert>}

            {!invite && !error && (
                <p className="mt-4 flex items-center gap-2 text-body-sm text-carbon-500">
                    <Loader2 size={14} className="animate-spin" />
                    {t('invite.loading')}
                </p>
            )}

            {invite && (
                <div className="mt-4 space-y-4">
                    <p dir="auto" className="text-body-sm leading-relaxed text-carbon-500">
                        {fmt(t('invite.invitedYou'), {
                            inviter: invite.inviter?.name ?? t('invite.aTeammate'),
                            org:     strong(invite.organization.name),
                            role:    <strong className="font-semibold text-brand">{ROLES.find(([v]) => v === invite.role)?.[1][lang === 'ar' ? 1 : 0] ?? invite.role}</strong>,
                        })}
                    </p>
                    <div className="rounded-xl border border-carbon-200 bg-carbon-50 px-4 py-3 text-body-sm text-carbon-500">
                        {t('invite.invitedEmail')} {strong(invite.email)}
                    </div>

                    {auth.user && auth.user.email.toLowerCase() === invite.email.toLowerCase() ? (
                        <PrimaryButton type="button" size="md" loading={working} onClick={accept} className="mt-2 w-full">
                            {t('invite.accept')}
                        </PrimaryButton>
                    ) : auth.user ? (
                        <AuthAlert tone="warning">
                            {fmt(t('invite.wrongAccount'), {
                                current: <strong>{auth.user.email}</strong>,
                                invited: <strong>{invite.email}</strong>,
                            })}
                        </AuthAlert>
                    ) : !invite.existing_user ? (
                        <NewPerson token={token} />
                    ) : (
                        <div className="mt-2 flex flex-col gap-3">
                            <PrimaryButton href={`/login?intended=${encodeURIComponent('/invitations/' + token)}`} size="md" className="w-full">
                                {t('invite.signInToAccept')}
                            </PrimaryButton>
                        </div>
                    )}
                </div>
            )}
        </AuthLayout>
    );
}

/** The link proves the address is theirs, so a name and a password are enough. */
function NewPerson({ token }: { token: string }) {
    const { t, lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const [data, setData] = useState({ name: '', password: '', password_confirmation: '' });
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [working, setWorking] = useState(false);
    const set = (name: keyof typeof data) => (e: { target: { value: string } }) => setData((d) => ({ ...d, [name]: e.target.value }));

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (working) return;
        if (data.password !== data.password_confirmation) {
            setErrors({ password_confirmation: tr('The two passwords are not the same.', 'كلمتا المرور غير متطابقتين.') });
            return;
        }
        setWorking(true);
        setErrors({});
        try {
            await axios.post(`/api/invitations/${token}/register`, data);
            await router.visit('/dashboard');
        } catch (error) {
            const found = fieldErrors(error, lang);
            setErrors(found.name || found.password ? found : { form: messageOf(error, lang) });
            setWorking(false);
        }
    };

    return (
        <form onSubmit={(e) => void submit(e)} className="space-y-4 pt-2">
            {errors.form && <AuthAlert tone="error">{errors.form}</AuthAlert>}
            <InputField label={tr('Your name', 'اسمك')} name="name" type="text" autoComplete="name" maxLength={120} required autoFocus value={data.name} onChange={set('name')} error={errors.name} />
            <InputField label={tr('Create a password', 'اختر كلمة مرور')} name="password" type="password" autoComplete="new-password" required value={data.password} onChange={set('password')} error={errors.password} />
            <PasswordRules value={data.password} />
            <InputField label={t('auth.confirmPassword')} name="password_confirmation" type="password" autoComplete="new-password" required value={data.password_confirmation} onChange={set('password_confirmation')} error={errors.password_confirmation} />
            <PrimaryButton type="submit" size="md" loading={working} className="w-full">{t('invite.accept')}</PrimaryButton>
        </form>
    );
}
