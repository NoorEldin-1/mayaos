'use client';

import { useEffect, useState, FormEventHandler } from 'react';
import { Head, router } from '@/lib/inertia';
import axios from 'axios';
import AppLayout from '@components/Layout/AppLayout';
import PageHeader from '@components/UI/PageHeader';
import { useTranslation } from '@hooks/useTranslation';

interface ProfileData {
    id:                  string;
    name:                string;
    email:               string;
    timezone:            string | null;
    weekly_digest:       boolean;
    show_welcome_screen: boolean;
    picture:             { id: string; path: string } | null;
    provider_name:       string | null;
    has_password:        boolean;
    created_at:          string | null;
}

const TIMEZONES = [
    'UTC', 'Africa/Cairo', 'Asia/Riyadh', 'Asia/Dubai', 'Asia/Kuwait', 'Asia/Baghdad',
    'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Istanbul',
    'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Sao_Paulo',
    'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Kolkata',
    'Australia/Sydney',
];

export default function Profile() {
    const { t } = useTranslation();

    const [data, setData]         = useState<ProfileData | null>(null);
    const [loading, setLoading]   = useState(true);

    // Account form
    const [name, setName]         = useState('');
    const [email, setEmail]       = useState('');
    const [timezone, setTimezone] = useState('');
    const [digest, setDigest]     = useState(false);
    const [accountErr, setAccountErr]   = useState<Record<string, string>>({});
    const [accountMsg, setAccountMsg]   = useState<string | null>(null);
    const [savingAccount, setSavingAccount] = useState(false);

    // Password form
    const [currentPw, setCurrentPw]   = useState('');
    const [newPw, setNewPw]           = useState('');
    const [confirmPw, setConfirmPw]   = useState('');
    const [pwErr, setPwErr]           = useState<Record<string, string>>({});
    const [pwMsg, setPwMsg]           = useState<string | null>(null);
    const [savingPw, setSavingPw]     = useState(false);

    // Delete
    const [showDelete, setShowDelete] = useState(false);
    const [deletePw, setDeletePw]     = useState('');
    const [deleteConfirm, setDeleteConfirm] = useState('');
    const [deleteErr, setDeleteErr]   = useState<string | null>(null);
    const [deleting, setDeleting]     = useState(false);

    // Highlight + scroll when arriving at /profile#security (e.g. from the
    // post-signup toast).
    const [highlightSecurity, setHighlightSecurity] = useState(false);

    useEffect(() => {
        axios.get('/api/profile').then(r => {
            const u = r.data.user as ProfileData;
            setData(u);
            setName(u.name);
            setEmail(u.email);
            setTimezone(u.timezone ?? 'UTC');
            setDigest(u.weekly_digest);
        }).finally(() => setLoading(false));
    }, []);

    // Runs once the sections exist. The page scrolls inside its own
    // container, so the browser won't jump to the hash on its own.
    useEffect(() => {
        if (loading || window.location.hash !== '#security') return;

        const section = document.getElementById('security');
        if (!section) return;

        section.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightSecurity(true);
        const timer = setTimeout(() => setHighlightSecurity(false), 2600);

        return () => clearTimeout(timer);
    }, [loading]);

    const saveAccount: FormEventHandler = async (e) => {
        e.preventDefault();
        setSavingAccount(true);
        setAccountErr({});
        setAccountMsg(null);
        try {
            await axios.put('/api/profile', {
                name, email, timezone, weekly_digest: digest,
            });
            setAccountMsg(t('profile.profileSaved'));
        } catch (err: any) {
            const errors = err.response?.data?.errors;
            if (errors) {
                setAccountErr(Object.fromEntries(Object.entries(errors).map(([k, v]: any) => [k, v[0]])));
            } else {
                setAccountErr({ _: err.response?.data?.message ?? t('common.error') });
            }
        } finally {
            setSavingAccount(false);
        }
    };

    const savePassword: FormEventHandler = async (e) => {
        e.preventDefault();
        setSavingPw(true);
        setPwErr({});
        setPwMsg(null);
        try {
            await axios.put('/api/profile/password', {
                current_password:      currentPw,
                password:              newPw,
                password_confirmation: confirmPw,
            });
            setPwMsg(t('profile.passwordSaved'));
            setCurrentPw(''); setNewPw(''); setConfirmPw('');
            if (data && !data.has_password) setData({ ...data, has_password: true });
        } catch (err: any) {
            const errors = err.response?.data?.errors;
            if (errors) {
                setPwErr(Object.fromEntries(Object.entries(errors).map(([k, v]: any) => [k, v[0]])));
            } else {
                setPwErr({ _: err.response?.data?.message ?? t('common.error') });
            }
        } finally {
            setSavingPw(false);
        }
    };

    const deleteAccount = async () => {
        setDeleting(true); setDeleteErr(null);
        try {
            await axios.delete('/api/profile', { data: { password: deletePw, confirm: deleteConfirm } });
            window.location.href = '/login';
        } catch (err: any) {
            setDeleteErr(err.response?.data?.errors?.password?.[0] ?? err.response?.data?.message ?? t('common.error'));
        } finally {
            setDeleting(false);
        }
    };

    if (loading || !data) {
        return (
            <AppLayout>
                <Head title={t('profile.title')} />
                <div className="text-carbon-500 text-sm animate-pulse">{t('common.loading')}</div>
            </AppLayout>
        );
    }

    return (
        <AppLayout>
            <Head title={t('profile.title')} />

            <div className="max-w-[820px] mx-auto flex flex-col gap-[24px]">
                {/* Header */}
                <PageHeader className="mb-0" eyebrow={t('page.eyebrow.account')} title={t('profile.title')} subtitle={t('profile.subtitle')} />

                {/* Profile summary card */}
                <div className="rounded-2xl border border-carbon-200 bg-card p-6 flex items-center gap-[16px]">
                    <div className="w-16 h-16 rounded-full bg-brand-gradient flex items-center justify-center text-white text-[24px] font-bold shrink-0 font-display">
                        {data.name?.[0]?.toUpperCase() ?? 'U'}
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="font-display text-[18px] font-bold text-carbon-900"><bdi>{data.name}</bdi></p>
                        <p dir="ltr" className="text-[13px] text-carbon-500 truncate text-start">{data.email}</p>
                        {data.created_at && (
                            <p className="text-[11px] text-carbon-500 mt-1">
                                {t('profile.memberSince')} {new Date(data.created_at).toLocaleDateString()}
                            </p>
                        )}
                    </div>
                </div>

                {/* Account section */}
                <form onSubmit={saveAccount} className="rounded-2xl border border-carbon-200 bg-card p-6 flex flex-col gap-[16px]">
                    <h2 className="text-body font-bold text-carbon-900">{t('profile.section.account')}</h2>

                    <Field label={t('profile.name')} error={accountErr.name}>
                        <input
                            type="text"
                            value={name}
                            onChange={e => setName(e.target.value)}
                            required
                            className="h-11 px-3.5 rounded-lg bg-card border border-carbon-200 text-carbon-900 text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                        />
                    </Field>

                    <Field label={t('profile.email')} error={accountErr.email}>
                        <input
                            type="email"
                            value={email}
                            onChange={e => setEmail(e.target.value)}
                            required
                            className="h-11 px-3.5 rounded-lg bg-card border border-carbon-200 text-carbon-900 text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                        />
                    </Field>

                    <Field label={t('profile.timezone')} error={accountErr.timezone}>
                        <select
                            value={timezone}
                            onChange={e => setTimezone(e.target.value)}
                            className="h-11 px-3.5 rounded-lg bg-card border border-carbon-200 text-carbon-900 text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                        >
                            {TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}
                        </select>
                    </Field>

                    <label className="flex items-start gap-[10px] cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={digest}
                            onChange={e => setDigest(e.target.checked)}
                            className="w-[18px] h-[18px] mt-[2px] rounded border-carbon-200 bg-carbon-50 accent-pulse-500"
                        />
                        <span>
                            <span className="block text-[14px] font-medium text-carbon-900">{t('profile.weeklyDigest')}</span>
                            <span className="block text-[12px] text-carbon-500">{t('profile.weeklyDigest.hint')}</span>
                        </span>
                    </label>

                    {accountMsg && (
                        <div className="rounded-xl bg-success-bg border border-success-border px-3 py-2.5 text-[13px] text-success">
                            {accountMsg}
                        </div>
                    )}
                    {accountErr._ && (
                        <div className="rounded-xl bg-error-bg border border-error-border px-3 py-2.5 text-[13px] text-error">
                            {accountErr._}
                        </div>
                    )}

                    <div className="flex justify-end">
                        <button
                            type="submit"
                            disabled={savingAccount}
                            className="h-10 px-5 rounded-lg text-[14px] font-semibold transition disabled:opacity-50 bg-carbon-900 text-carbon-0 hover:bg-carbon-800"
                        >
                            {savingAccount ? t('settings.saving') : t('profile.saveProfile')}
                        </button>
                    </div>
                </form>

                {/* Password section — #security is linked from the post-signup toast */}
                <form
                    id="security"
                    onSubmit={savePassword}
                    className={`scroll-mt-[24px] rounded-[12px] border bg-card p-[24px] flex flex-col gap-[16px] transition-all duration-500 ${
                        highlightSecurity
                            ? 'border-pulse-500 ring-4 ring-pulse-500/15'
                            : 'border-carbon-200'
                    }`}
                >
                    <h2 className="text-body font-bold text-carbon-900">{t('profile.section.security')}</h2>

                    {!data.has_password && data.provider_name && (
                        <div className="rounded-xl bg-pulse-500/10 border border-pulse-500/30 px-3 py-2.5 text-[13px] text-carbon-900">
                            {t('profile.socialAccount').replace('{provider}', data.provider_name)}
                        </div>
                    )}

                    {data.has_password && (
                        <Field label={t('profile.currentPassword')} error={pwErr.current_password}>
                            <input
                                type="password"
                                value={currentPw}
                                onChange={e => setCurrentPw(e.target.value)}
                                autoComplete="current-password"
                                className="h-11 px-3.5 rounded-lg bg-card border border-carbon-200 text-carbon-900 text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                            />
                        </Field>
                    )}

                    <Field label={t('profile.newPassword')} error={pwErr.password}>
                        <input
                            type="password"
                            value={newPw}
                            onChange={e => setNewPw(e.target.value)}
                            autoComplete="new-password"
                            minLength={8}
                            className="h-11 px-3.5 rounded-lg bg-card border border-carbon-200 text-carbon-900 text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                        />
                    </Field>

                    <Field label={t('profile.confirmPassword')}>
                        <input
                            type="password"
                            value={confirmPw}
                            onChange={e => setConfirmPw(e.target.value)}
                            autoComplete="new-password"
                            minLength={8}
                            className="h-11 px-3.5 rounded-lg bg-card border border-carbon-200 text-carbon-900 text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                        />
                    </Field>

                    {pwMsg && (
                        <div className="rounded-xl bg-success-bg border border-success-border px-3 py-2.5 text-[13px] text-success">
                            {pwMsg}
                        </div>
                    )}
                    {pwErr._ && (
                        <div className="rounded-xl bg-error-bg border border-error-border px-3 py-2.5 text-[13px] text-error">
                            {pwErr._}
                        </div>
                    )}

                    <div className="flex justify-end">
                        <button
                            type="submit"
                            disabled={savingPw || !newPw || !confirmPw}
                            className="h-10 px-5 rounded-lg text-[14px] font-semibold transition disabled:opacity-50 bg-carbon-900 text-carbon-0 hover:bg-carbon-800"
                        >
                            {savingPw ? t('settings.saving') : t('profile.savePassword')}
                        </button>
                    </div>
                </form>

                {/* Danger zone */}
                <div className="rounded-2xl border border-error-border bg-error-bg p-6 flex flex-col gap-[12px]">
                    <h2 className="text-[16px] font-semibold text-error">{t('profile.section.danger')}</h2>
                    <p className="text-[13px] text-carbon-500 leading-relaxed">{t('profile.deleteWarning')}</p>

                    {!showDelete ? (
                        <div>
                            <button
                                type="button"
                                onClick={() => setShowDelete(true)}
                                className="h-10 px-4 rounded-lg border border-error-border text-error text-[13px] font-medium hover:bg-error-bg transition-colors"
                            >
                                {t('profile.deleteAccount')}
                            </button>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-[10px] mt-[4px]">
                            {data.has_password && (
                                <input
                                    type="password"
                                    value={deletePw}
                                    onChange={e => setDeletePw(e.target.value)}
                                    placeholder={t('profile.deletePasswordPh')}
                                    autoComplete="current-password"
                                    className="h-11 px-3.5 rounded-lg bg-card border border-carbon-200 text-carbon-900 text-[14px] outline-none transition focus:border-error focus:ring-2 focus:ring-error/10"
                                />
                            )}
                            <input
                                type="text"
                                value={deleteConfirm}
                                onChange={e => setDeleteConfirm(e.target.value)}
                                placeholder={t('profile.deleteConfirm')}
                                className="h-11 px-3.5 rounded-lg bg-card border border-carbon-200 text-carbon-900 text-[14px] outline-none transition focus:border-error focus:ring-2 focus:ring-error/10"
                            />
                            {deleteErr && (
                                <div className="rounded-xl bg-error-bg border border-error-border px-3 py-2.5 text-[13px] text-error">
                                    {deleteErr}
                                </div>
                            )}
                            <div className="flex gap-[8px]">
                                <button
                                    type="button"
                                    onClick={() => { setShowDelete(false); setDeletePw(''); setDeleteConfirm(''); setDeleteErr(null); }}
                                    className="h-[38px] px-[16px] rounded-[10px] border border-carbon-200 text-carbon-900 text-[13px] font-medium hover:bg-carbon-100 transition-colors"
                                >
                                    {t('profile.cancel')}
                                </button>
                                <button
                                    type="button"
                                    onClick={deleteAccount}
                                    disabled={deleting || deleteConfirm !== 'DELETE'}
                                    className="h-10 px-4 rounded-lg bg-error text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 transition"
                                >
                                    {deleting ? t('common.loading') : t('profile.deleteBtn')}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </AppLayout>
    );
}

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-[6px]">
            <label className="text-[12px] font-medium text-carbon-500">{label}</label>
            {children}
            {error && <p className="text-[12px] text-error">{error}</p>}
        </div>
    );
}
