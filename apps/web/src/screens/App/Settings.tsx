'use client';

import { useState, useEffect } from 'react';
import { Head } from '@/lib/inertia';
import axios from 'axios';
import AppLayout from '@components/Layout/AppLayout';
import PageHeader from '@components/UI/PageHeader';
import Tabs from '@components/UI/Tabs';
import { useTranslation } from '@hooks/useTranslation';

interface OrgSettings {
    id: string;
    name: string;
    shortlink: 'NO' | 'ALL' | 'MIXED';
    subscription_tier: string;
}

interface Member {
    id: string;
    user: { id: string; name: string; email: string };
    role: string;
    disabled: boolean;
}

interface Invitation {
    id:         string;
    email:      string;
    role:       string;
    expires_at: string;
    created_at: string;
}

interface NotificationPrefs {
    email: {
        post_published: boolean;
        post_failed:    boolean;
        weekly_digest:  boolean;
    };
    push: {
        post_published: boolean;
        post_failed:    boolean;
    };
}

type Tab = 'general' | 'team' | 'notifications' | 'tokens';

const isTab = (v: string): v is Tab => v === 'general' || v === 'team' || v === 'notifications' || v === 'tokens';

interface ApiToken {
    id:             number;
    name:           string;
    abilities:      string[];
    last_used_at:   string | null;
    created_at:     string | null;
    token_preview:  string;
}

const ABILITY_OPTIONS: { value: string; label: string }[] = [
    { value: '*',                  label: 'tokens.ab.all' },
    { value: 'posts:read',         label: 'tokens.ab.postsRead' },
    { value: 'posts:write',        label: 'tokens.ab.postsWrite' },
    { value: 'integrations:read',  label: 'tokens.ab.intRead' },
    { value: 'media:read',         label: 'tokens.ab.mediaRead' },
    { value: 'media:write',        label: 'tokens.ab.mediaWrite' },
    { value: 'analytics:read',     label: 'tokens.ab.analyticsRead' },
    { value: 'notifications:read', label: 'tokens.ab.notifRead' },
];

const readTabFromHash = (): Tab => {
    if (typeof window === 'undefined') return 'general';
    const raw = window.location.hash.replace('#', '');
    if (isTab(raw)) return raw;
    return window.location.pathname === '/settings/team' ? 'team' : 'general';
};

export default function Settings() {
    const { t } = useTranslation();
    const [settings, setSettings] = useState<OrgSettings | null>(null);
    const [team, setTeam]         = useState<Member[]>([]);
    const [invitations, setInvitations] = useState<Invitation[]>([]);
    const [tab, setTabState]      = useState<Tab>(readTabFromHash);
    const [saving, setSaving]     = useState(false);
    const [name, setName]         = useState('');
    const [shortlink, setShortlink] = useState<'NO' | 'ALL' | 'MIXED'>('NO');
    const [prefs, setPrefs]       = useState<NotificationPrefs | null>(null);
    const [savingPrefs, setSavingPrefs] = useState(false);
    const [inviteEmail, setInviteEmail] = useState('');
    const [inviteRole,  setInviteRole]  = useState<'ADMIN' | 'USER'>('USER');
    const [inviting,    setInviting]    = useState(false);
    const [teamError,   setTeamError]   = useState<string | null>(null);
    const [teamFlash,   setTeamFlash]   = useState<string | null>(null);

    const loadTeam = () => {
        axios.get('/api/team').then(r => {
            setTeam(r.data.members);
            setInvitations(r.data.invitations);
        });
    };

    const [tokens, setTokens]               = useState<ApiToken[]>([]);
    const [tokenName, setTokenName]         = useState('');
    const [tokenAbilities, setTokenAbilities] = useState<string[]>(['*']);
    const [newTokenValue, setNewTokenValue] = useState<string | null>(null);
    const [creatingToken, setCreatingToken] = useState(false);
    const [tokenError, setTokenError]       = useState<string | null>(null);

    const loadTokens = () => {
        axios.get('/api/tokens').then(r => setTokens(r.data.tokens));
    };

    const createToken = async () => {
        if (!tokenName.trim()) return;
        setCreatingToken(true);
        setTokenError(null);
        try {
            const res = await axios.post('/api/tokens', { name: tokenName.trim(), abilities: tokenAbilities });
            setNewTokenValue(res.data.token);
            setTokenName('');
            loadTokens();
        } catch (e: unknown) {
            setTokenError(errorMessage(e));
        } finally {
            setCreatingToken(false);
        }
    };

    const revokeToken = async (id: number) => {
        if (!window.confirm(t('tokens.revokeConfirm'))) return;
        setTokenError(null);
        try {
            await axios.delete(`/api/tokens/${id}`);
            loadTokens();
        } catch (e: unknown) {
            setTokenError(errorMessage(e));
        }
    };

    const toggleAbility = (value: string) => {
        setTokenAbilities(prev => {
            // Full access is exclusive — selecting it clears the rest, selecting another clears '*'.
            if (value === '*') return prev.includes('*') ? [] : ['*'];
            const without = prev.filter(a => a !== '*');
            return without.includes(value) ? without.filter(a => a !== value) : [...without, value];
        });
    };

    const setTab = (next: Tab) => {
        setTabState(next);
        if (typeof window !== 'undefined') {
            history.replaceState(null, '', `#${next}`);
        }
    };

    useEffect(() => {
        axios.get('/api/settings').then(r => {
            setSettings(r.data.organization);
            setName(r.data.organization.name);
            setShortlink(r.data.organization.shortlink);
        });
        loadTeam();
        loadTokens();
        axios.get('/api/settings/notifications').then(r => setPrefs(r.data.notification_prefs));

        // Keep tab in sync with hash changes (e.g., back/forward navigation)
        const onHash = () => setTabState(readTabFromHash());
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    const savePrefs = async () => {
        if (!prefs) return;
        setSavingPrefs(true);
        try {
            const res = await axios.put('/api/settings/notifications', { notification_prefs: prefs });
            setPrefs(res.data.notification_prefs);
        } finally {
            setSavingPrefs(false);
        }
    };

    const togglePref = (group: 'email' | 'push', key: string) => {
        if (!prefs) return;
        setPrefs({
            ...prefs,
            [group]: { ...prefs[group], [key]: !(prefs[group] as any)[key] },
        });
    };

    const save = async () => {
        setSaving(true);
        try {
            const res = await axios.post('/api/settings', { name, shortlink });
            setSettings(res.data);
            setName(res.data.name);
        } finally {
            setSaving(false);
        }
    };

    const errorMessage = (e: unknown): string => {
        if (e && typeof e === 'object' && 'response' in e) {
            const r = (e as { response?: { data?: { message?: string } } }).response;
            return r?.data?.message ?? t('settings.actionFailed');
        }
        return t('settings.actionFailed');
    };

    const sendInvite = async () => {
        setInviting(true);
        setTeamError(null);
        setTeamFlash(null);
        try {
            await axios.post('/api/team/invite', { email: inviteEmail.trim(), role: inviteRole });
            setInviteEmail('');
            setTeamFlash(t('settings.invite.sent'));
            loadTeam();
        } catch (e: unknown) {
            setTeamError(errorMessage(e));
        } finally {
            setInviting(false);
        }
    };

    const revokeInvite = async (id: string) => {
        setTeamError(null);
        try {
            await axios.delete(`/api/team/invitations/${id}`);
            loadTeam();
        } catch (e: unknown) {
            setTeamError(errorMessage(e));
        }
    };

    const changeRole = async (userId: string, role: string) => {
        setTeamError(null);
        try {
            await axios.patch(`/api/team/members/${userId}/role`, { role });
            loadTeam();
        } catch (e: unknown) {
            setTeamError(errorMessage(e));
        }
    };

    const removeMember = async (userId: string) => {
        if (!window.confirm(t('settings.removeConfirm'))) return;
        setTeamError(null);
        try {
            await axios.delete(`/api/team/members/${userId}`);
            loadTeam();
        } catch (e: unknown) {
            setTeamError(errorMessage(e));
        }
    };

    return (
        <AppLayout>
            <Head title={t('settings.title')} />
            <div>
                <PageHeader eyebrow={t('page.eyebrow.workspace')} title={t('settings.title')} subtitle={t('settings.sub')} />

                {/* Tabs */}
                <Tabs
                    tabs={(['general', 'team', 'notifications', 'tokens'] as const).map(key => ({
                        key,
                        label: t(`settings.tab.${key}`),
                    }))}
                    active={tab}
                    onChange={setTab}
                />

                {tab === 'general' && settings && (
                    <div className="bg-card border border-carbon-200 rounded-2xl p-6 max-w-[560px] flex flex-col gap-5">
                        {/* Name */}
                        <div className="flex flex-col gap-[8px]">
                            <label className="text-[13px] font-medium text-carbon-700">{t('settings.orgName')}</label>
                            <input
                                value={name}
                                onChange={e => setName(e.target.value)}
                                className="h-11 px-3.5 bg-card border border-carbon-200 rounded-lg text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                            />
                        </div>

                        {/* Short link */}
                        <div className="flex flex-col gap-[8px]">
                            <label className="text-[13px] font-medium text-carbon-700">{t('settings.shortLinks')}</label>
                            <select
                                value={shortlink}
                                onChange={e => setShortlink(e.target.value as any)}
                                className="h-11 px-3.5 bg-card border border-carbon-200 rounded-lg text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                            >
                                <option value="NO">{t('settings.shortLinks.NO')}</option>
                                <option value="ALL">{t('settings.shortLinks.ALL')}</option>
                                <option value="MIXED">{t('settings.shortLinks.MIXED')}</option>
                            </select>
                        </div>

                        <div className="flex items-center justify-between">
                            <span className="text-[12px] text-carbon-500">{t('settings.plan')}: <span className="rounded-full bg-pulse-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-pulse-600">{settings.subscription_tier}</span></span>
                            <button
                                onClick={save}
                                disabled={saving}
                                className="h-10 px-5 rounded-lg text-[14px] font-semibold transition disabled:opacity-50 bg-carbon-900 text-carbon-0 hover:bg-carbon-800"
                            >
                                {saving ? t('settings.saving') : t('settings.save')}
                            </button>
                        </div>
                    </div>
                )}

                {tab === 'notifications' && prefs && (
                    <div className="bg-card border border-carbon-200 rounded-2xl p-6 max-w-[680px] flex flex-col gap-8">
                        {/* Email section */}
                        <div className="flex flex-col gap-[16px]">
                            <div>
                                <h2 className="text-body font-bold text-carbon-900 mb-1">{t('settings.notif.email.title')}</h2>
                                <p className="text-[13px] text-carbon-500">{t('settings.notif.email.body')}</p>
                            </div>
                            {[
                                { key: 'post_published', label: t('settings.notif.post_published'), hint: t('settings.notif.post_published.email.hint') },
                                { key: 'post_failed',    label: t('settings.notif.post_failed'),    hint: t('settings.notif.post_failed.email.hint') },
                                { key: 'weekly_digest',  label: t('settings.notif.weekly_digest'),  hint: t('settings.notif.weekly_digest.email.hint') },
                            ].map(item => (
                                <label key={item.key} className="flex items-start justify-between gap-[16px] cursor-pointer select-none">
                                    <div className="flex flex-col gap-[2px]">
                                        <span className="text-[14px] font-medium text-carbon-900">{item.label}</span>
                                        <span className="text-[12px] text-carbon-500">{item.hint}</span>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={(prefs.email as any)[item.key] ?? false}
                                        onChange={() => togglePref('email', item.key)}
                                        className="w-[40px] h-[22px] mt-[2px] appearance-none rounded-full bg-carbon-200 relative cursor-pointer transition-colors checked:bg-pulse-500 before:content-[''] before:absolute before:start-[2px] before:top-[2px] before:w-[18px] before:h-[18px] before:bg-white before:rounded-full before:transition-transform checked:before:translate-x-[18px] rtl:checked:before:-translate-x-[18px]"
                                    />
                                </label>
                            ))}
                        </div>

                        {/* Push section */}
                        <div className="flex flex-col gap-4 pt-6 border-t border-carbon-100">
                            <div>
                                <h2 className="text-body font-bold text-carbon-900 mb-1">{t('settings.notif.push.title')}</h2>
                                <p className="text-[13px] text-carbon-500">{t('settings.notif.push.body')}</p>
                            </div>
                            {[
                                { key: 'post_published', label: t('settings.notif.post_published'), hint: t('settings.notif.post_published.push.hint') },
                                { key: 'post_failed',    label: t('settings.notif.post_failed'),    hint: t('settings.notif.post_failed.push.hint') },
                            ].map(item => (
                                <label key={item.key} className="flex items-start justify-between gap-[16px] cursor-pointer select-none">
                                    <div className="flex flex-col gap-[2px]">
                                        <span className="text-[14px] font-medium text-carbon-900">{item.label}</span>
                                        <span className="text-[12px] text-carbon-500">{item.hint}</span>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={(prefs.push as any)[item.key] ?? false}
                                        onChange={() => togglePref('push', item.key)}
                                        className="w-[40px] h-[22px] mt-[2px] appearance-none rounded-full bg-carbon-200 relative cursor-pointer transition-colors checked:bg-pulse-500 before:content-[''] before:absolute before:start-[2px] before:top-[2px] before:w-[18px] before:h-[18px] before:bg-white before:rounded-full before:transition-transform checked:before:translate-x-[18px] rtl:checked:before:-translate-x-[18px]"
                                    />
                                </label>
                            ))}
                        </div>

                        <div className="flex justify-end">
                            <button
                                onClick={savePrefs}
                                disabled={savingPrefs}
                                className="h-10 px-5 rounded-lg text-[14px] font-semibold transition disabled:opacity-50 bg-carbon-900 text-carbon-0 hover:bg-carbon-800"
                            >
                                {savingPrefs ? t('settings.notif.savingPrefs') : t('settings.notif.savePrefs')}
                            </button>
                        </div>
                    </div>
                )}

                {tab === 'team' && (
                    <div className="flex flex-col gap-[16px] max-w-[900px]">
                        {/* Invite form */}
                        <div className="bg-card border border-carbon-200 rounded-2xl p-5 flex flex-col gap-3">
                            <div className="flex flex-col gap-[4px]">
                                <h2 className="text-body font-bold text-carbon-900">{t('settings.invite.title')}</h2>
                                <p className="text-[12px] text-carbon-500">{t('settings.invite.body')}</p>
                            </div>
                            <div className="flex flex-col sm:flex-row gap-[8px]">
                                <input
                                    type="email"
                                    value={inviteEmail}
                                    onChange={e => setInviteEmail(e.target.value)}
                                    placeholder="teammate@company.com"
                                    dir="ltr" className="flex-1 h-10 px-3 text-start bg-card border border-carbon-200 rounded-lg text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                                />
                                <select
                                    value={inviteRole}
                                    onChange={e => setInviteRole(e.target.value as 'ADMIN' | 'USER')}
                                    className="h-10 px-3 bg-card border border-carbon-200 rounded-lg text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                                >
                                    <option value="USER">USER</option>
                                    <option value="ADMIN">ADMIN</option>
                                </select>
                                <button
                                    onClick={sendInvite}
                                    disabled={inviting || inviteEmail.trim() === ''}
                                    className="h-10 px-5 rounded-lg text-[14px] font-semibold transition disabled:opacity-50 bg-carbon-900 text-carbon-0 hover:bg-carbon-800"
                                >
                                    {inviting ? t('settings.invite.sending') : t('settings.invite.send')}
                                </button>
                            </div>
                            {teamFlash && (
                                <div className="text-[13px] text-success">{teamFlash}</div>
                            )}
                            {teamError && (
                                <div className="text-[13px] text-error">{teamError}</div>
                            )}
                        </div>

                        {/* Pending invitations */}
                        {invitations.length > 0 && (
                            <div className="bg-card border border-carbon-200 rounded-2xl overflow-hidden">
                                <div className="px-5 py-4 border-b border-carbon-100">
                                    <h3 className="flex items-center gap-2 text-[14px] font-bold text-carbon-900">{t('settings.pending')} <span className="rounded-full bg-carbon-100 px-2 py-0.5 font-mono text-[11px] font-medium text-carbon-500">{invitations.length}</span></h3>
                                </div>
                                <table className="w-full border-collapse">
                                    <thead>
                                        <tr className="h-10 bg-carbon-50 border-b border-carbon-100">
                                            <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('settings.team.email')}</th>
                                            <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('settings.team.role')}</th>
                                            <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('settings.expires')}</th>
                                            <th className="px-4 text-end"></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {invitations.map(inv => (
                                            <tr key={inv.id} className="border-b border-carbon-100 last:border-0">
                                                <td className="px-[16px] py-[12px] text-[14px] text-carbon-900"><bdi>{inv.email}</bdi></td>
                                                <td className="px-[16px] py-[12px] text-[14px]">
                                                    <span className="px-2 py-0.5 bg-pulse-500/10 text-pulse-600 rounded-full font-mono text-[11px] font-semibold">{inv.role}</span>
                                                </td>
                                                <td className="px-[16px] py-[12px] text-[12px] text-carbon-500">
                                                    {new Date(inv.expires_at).toLocaleDateString()}
                                                </td>
                                                <td className="px-[16px] py-[12px] text-end">
                                                    <button
                                                        onClick={() => revokeInvite(inv.id)}
                                                        className="text-[12px] px-[10px] py-[4px] rounded-[6px] border border-error-border text-error hover:bg-error-bg transition-colors"
                                                    >
                                                        {t('settings.revoke')}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        {/* Members */}
                        <div className="bg-card border border-carbon-200 rounded-2xl overflow-hidden">
                            <div className="px-5 py-4 border-b border-carbon-100">
                                <h3 className="flex items-center gap-2 text-[14px] font-bold text-carbon-900">{t('settings.members')} <span className="rounded-full bg-carbon-100 px-2 py-0.5 font-mono text-[11px] font-medium text-carbon-500">{team.length}</span></h3>
                            </div>
                            <table className="w-full border-collapse">
                                <thead>
                                    <tr className="h-10 bg-carbon-50 border-b border-carbon-100">
                                        <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('settings.team.name')}</th>
                                        <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('settings.team.email')}</th>
                                        <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('settings.team.role')}</th>
                                        <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('settings.team.status')}</th>
                                        <th className="px-4 text-end"></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {team.map(m => (
                                        <tr key={m.user.id} className="border-b border-carbon-100 hover:bg-carbon-50 last:border-0">
                                            <td className="px-[16px] py-[12px] text-[14px] font-medium text-carbon-900"><bdi>{m.user.name}</bdi></td>
                                            <td className="px-[16px] py-[12px] text-[14px] text-carbon-500"><bdi>{m.user.email}</bdi></td>
                                            <td className="px-[16px] py-[12px] text-[14px]">
                                                <select
                                                    value={m.role}
                                                    onChange={e => changeRole(m.user.id, e.target.value)}
                                                    className="bg-card border border-carbon-200 rounded-md px-2 py-1 font-mono text-[11px] outline-none focus:border-carbon-400"
                                                >
                                                    <option value="SUPERADMIN">SUPERADMIN</option>
                                                    <option value="ADMIN">ADMIN</option>
                                                    <option value="USER">USER</option>
                                                </select>
                                            </td>
                                            <td className="px-[16px] py-[12px] text-[14px]">
                                                <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${m.disabled ? 'text-error' : 'text-success'}`}><span className={`size-1.5 rounded-full ${m.disabled ? 'bg-error' : 'bg-success'}`} />
                                                    {m.disabled ? t('settings.team.disabled') : t('settings.team.active')}
                                                </span>
                                            </td>
                                            <td className="px-[16px] py-[12px] text-end">
                                                <button
                                                    onClick={() => removeMember(m.user.id)}
                                                    className="text-[12px] px-[10px] py-[4px] rounded-[6px] border border-error-border text-error hover:bg-error-bg transition-colors"
                                                >
                                                    {t('settings.remove')}
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                    {team.length === 0 && (
                                        <tr>
                                            <td colSpan={5} className="px-[16px] py-[24px] text-center text-[14px] text-carbon-500">
                                                {t('settings.team.empty')}
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {tab === 'tokens' && (
                    <div className="flex flex-col gap-[16px] max-w-[900px]">
                        {/* Create form */}
                        <div className="bg-card border border-carbon-200 rounded-2xl p-5 flex flex-col gap-4">
                            <div className="flex flex-col gap-[4px]">
                                <h2 className="text-body font-bold text-carbon-900">{t('tokens.create.title')}</h2>
                                <p className="text-[12px] text-carbon-500">
                                    {t('tokens.create.body1')} <code dir="ltr" className="px-1 py-0.5 rounded bg-carbon-100 font-mono text-[11px]">/api/v1/*</code>.{' '}
                                    {t('tokens.create.body2')}
                                </p>
                            </div>

                            <div className="flex flex-col gap-[8px]">
                                <label className="text-[12px] font-medium text-carbon-700">{t('tokens.name')}</label>
                                <input
                                    value={tokenName}
                                    onChange={e => setTokenName(e.target.value)}
                                    placeholder="My CI bot"
                                    className="h-10 px-3 bg-card border border-carbon-200 rounded-lg text-[14px] outline-none transition focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                                />
                            </div>

                            <div className="flex flex-col gap-[8px]">
                                <label className="text-[12px] font-medium text-carbon-700">{t('tokens.abilities')}</label>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-[6px]">
                                    {ABILITY_OPTIONS.map(opt => (
                                        <label key={opt.value} className="flex items-center gap-[8px] text-[13px] cursor-pointer select-none">
                                            <input
                                                type="checkbox"
                                                checked={tokenAbilities.includes(opt.value)}
                                                onChange={() => toggleAbility(opt.value)}
                                                className="w-4 h-4 rounded border-carbon-200 accent-pulse-500"
                                            />
                                            <span className="text-carbon-800">{t(opt.label)}</span>
                                            <code dir="ltr" className="font-mono text-[11px] text-carbon-500">{opt.value}</code>
                                        </label>
                                    ))}
                                </div>
                            </div>

                            <div className="flex justify-end">
                                <button
                                    onClick={createToken}
                                    disabled={creatingToken || tokenName.trim() === '' || tokenAbilities.length === 0}
                                    className="h-10 px-5 rounded-lg text-[14px] font-semibold transition disabled:opacity-50 bg-carbon-900 text-carbon-0 hover:bg-carbon-800"
                                >
                                    {creatingToken ? t('tokens.creating') : t('tokens.generate')}
                                </button>
                            </div>

                            {tokenError && (
                                <div className="text-[13px] text-error">{tokenError}</div>
                            )}

                            {newTokenValue && (
                                <div className="bg-success-bg border border-success-border rounded-xl p-3.5 flex flex-col gap-2">
                                    <p className="text-[13px] text-success">
                                        {t('tokens.copyNow')}
                                    </p>
                                    <div className="flex items-center gap-[8px]">
                                        <code dir="ltr" className="flex-1 bg-card border border-carbon-200 rounded-lg px-3 py-2 font-mono text-[12px] text-carbon-900 break-all">
                                            {newTokenValue}
                                        </code>
                                        <button
                                            onClick={() => navigator.clipboard.writeText(newTokenValue)}
                                            className="text-[12px] font-medium px-3 py-2 rounded-lg bg-carbon-900 text-carbon-0 hover:bg-carbon-800 transition-colors whitespace-nowrap"
                                        >
                                            {t('tokens.copy')}
                                        </button>
                                        <button
                                            onClick={() => setNewTokenValue(null)}
                                            className="text-[12px] font-medium px-3 py-2 rounded-lg border border-carbon-200 bg-card text-carbon-700 hover:text-carbon-900 transition-colors"
                                        >
                                            {t('tokens.done')}
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Existing tokens */}
                        <div className="bg-card border border-carbon-200 rounded-2xl overflow-hidden">
                            <div className="px-5 py-4 border-b border-carbon-100 flex items-center justify-between">
                                <h3 className="flex items-center gap-2 text-[14px] font-bold text-carbon-900">{t('tokens.active')} <span className="rounded-full bg-carbon-100 px-2 py-0.5 font-mono text-[11px] font-medium text-carbon-500">{tokens.length}</span></h3>
                            </div>
                            <table className="w-full border-collapse">
                                <thead>
                                    <tr className="h-10 bg-carbon-50 border-b border-carbon-100">
                                        <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('tokens.colName')}</th>
                                        <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('tokens.abilities')}</th>
                                        <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('tokens.lastUsed')}</th>
                                        <th className="px-4 text-start font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500">{t('tokens.created')}</th>
                                        <th className="px-4 text-end"></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {tokens.length === 0 && (
                                        <tr><td colSpan={5} className="px-[16px] py-[24px] text-center text-[14px] text-carbon-500">
                                            {t('tokens.empty')}
                                        </td></tr>
                                    )}
                                    {tokens.map(tok => (
                                        <tr key={tok.id} className="border-b border-carbon-100 last:border-0 hover:bg-carbon-50">
                                            <td className="px-[16px] py-[12px] text-[14px]">
                                                <div className="flex flex-col">
                                                    <span className="font-medium text-carbon-900"><bdi>{tok.name}</bdi></span>
                                                    <span dir="ltr" className="text-start font-mono text-[11px] text-carbon-500">…{tok.token_preview}</span>
                                                </div>
                                            </td>
                                            <td className="px-[16px] py-[12px] text-[12px]">
                                                <div className="flex flex-wrap gap-[4px]">
                                                    {tok.abilities.map(a => (
                                                        <span key={a} dir="ltr" className="px-1.5 py-0.5 bg-pulse-500/10 text-pulse-600 rounded font-mono text-[10px]">{a}</span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-[16px] py-[12px] text-[12px] text-carbon-500">
                                                {tok.last_used_at ? new Date(tok.last_used_at).toLocaleString() : t('tokens.never')}
                                            </td>
                                            <td className="px-[16px] py-[12px] text-[12px] text-carbon-500">
                                                {tok.created_at ? new Date(tok.created_at).toLocaleDateString() : '—'}
                                            </td>
                                            <td className="px-[16px] py-[12px] text-end">
                                                <button
                                                    onClick={() => revokeToken(tok.id)}
                                                    className="text-[12px] px-[10px] py-[4px] rounded-[6px] border border-error-border text-error hover:bg-error-bg transition-colors"
                                                >
                                                    {t('settings.revoke')}
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <div className="bg-card border border-carbon-200 rounded-2xl p-5 flex flex-col gap-2">
                            <h3 className="text-[14px] font-bold text-carbon-900">{t('tokens.using.title')}</h3>
                            <p className="text-[12px] text-carbon-500 leading-relaxed">
                                {t('tokens.using.body')} <code dir="ltr" className="px-1 py-0.5 rounded bg-carbon-100 font-mono text-[11px]">/api/v1/*</code>:
                            </p>
                            <pre dir="ltr" className="bg-[#111113] text-[#e7e7ea] ring-1 ring-inset ring-white/10 rounded-xl p-4 font-mono text-[12px] leading-relaxed overflow-x-auto"><code>{`curl ${typeof window !== 'undefined' ? window.location.origin : ''}/api/v1/posts \\
  -H "Authorization: Bearer YOUR_TOKEN" \\
  -H "Accept: application/json"`}</code></pre>
                            <p className="text-[12px] text-carbon-500">
                                {t('tokens.ref')} <a dir="ltr" href="/api-reference.md" target="_blank" className="underline text-pulse-600 hover:opacity-80">/api-reference.md</a>
                            </p>
                        </div>
                    </div>
                )}
            </div>
        </AppLayout>
    );
}
