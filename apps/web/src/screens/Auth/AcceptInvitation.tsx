'use client';

import { useEffect, useState } from 'react';
import { Head, usePage, router } from '@/lib/inertia';
import axios from 'axios';
import { Loader2, Users } from 'lucide-react';
import AuthLayout from '@components/Brand/AuthLayout';
import PrimaryButton from '@components/Brand/PrimaryButton';
import { AuthAlert, AuthHeading, fmt } from '@components/Brand/authParts';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';

interface InvitationProps {
    token: string;
}

interface InvitationDetails {
    email:        string;
    role:         string;
    organization: { id: string; name: string };
    inviter:      { name: string; email: string } | null;
    expires_at:   string;
}

export default function AcceptInvitation({ token }: InvitationProps) {
    const { t } = useTranslation();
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
        <AuthLayout>
            <Head title={t('invite.head')} />

            <span className="mb-6 grid size-12 place-items-center rounded-2xl bg-brand-gradient text-white shadow-card">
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
                            role:    <strong className="font-semibold text-pulse-600 dark:text-pulse-400">{invite.role}</strong>,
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
                    ) : (
                        <div className="mt-2 flex flex-col gap-3">
                            <PrimaryButton href={`/login?intended=${encodeURIComponent('/invitations/' + token)}`} size="md" className="w-full">
                                {t('invite.signInToAccept')}
                            </PrimaryButton>
                            <PrimaryButton href={`/register?invited=${encodeURIComponent(invite.email)}`} variant="outline" size="md" className="w-full">
                                {t('invite.createAccount')}
                            </PrimaryButton>
                        </div>
                    )}
                </div>
            )}
        </AuthLayout>
    );
}
