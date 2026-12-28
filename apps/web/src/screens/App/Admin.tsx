'use client';

import { useEffect, useState } from 'react';
import { Head } from '@/lib/inertia';
import axios from 'axios';
import {
    AlertTriangle, BookOpen, Bot, Building2, CalendarCheck, Cpu, CreditCard, FileText, Gauge, ScrollText, Search, Settings2, Users,
} from 'lucide-react';
import AppLayout from '@components/Layout/AppLayout';
import PageHeader from '@components/UI/PageHeader';
import KpiCard from '@components/UI/KpiCard';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { SHOW_COMING_SOON } from '@/lib/features';

interface Stats {
    users:         number;
    organizations: number;
    posts:         number;
    posts_today:   number;
    errors:        number;
}

interface AdminUser {
    id:                  string;
    name:                string;
    email:               string;
    isSuperAdmin:        boolean;
    email_verified_at:   string | null;
    organizations_count: number;
    created_at:          string | null;
    deleted_at:          string | null;
}

interface UsersPage {
    data:         AdminUser[];
    current_page: number;
    last_page:    number;
    total:        number;
}

export default function Admin() {
    const { t } = useTranslation();
    const [stats, setStats]   = useState<Stats | null>(null);
    const [users, setUsers]   = useState<AdminUser[]>([]);
    const [meta, setMeta]     = useState<{ page: number; last: number; total: number }>({ page: 1, last: 1, total: 0 });
    const [query, setQuery]   = useState('');
    const [loading, setLoad]  = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [error, setError]   = useState<string | null>(null);

    const fetchStats = () => {
        axios.get<Stats>('/api/admin/stats').then(r => setStats(r.data)).catch(() => setStats(null));
    };

    const fetchUsers = (q: string = query) => {
        setLoad(true);
        axios.get<UsersPage>('/api/admin/users', { params: { q } })
            .then(r => {
                setUsers(r.data.data);
                setMeta({ page: r.data.current_page, last: r.data.last_page, total: r.data.total });
            })
            .catch(() => setUsers([]))
            .finally(() => setLoad(false));
    };

    useEffect(() => { fetchStats(); fetchUsers(''); }, []);

    const action = async (id: string, kind: 'disable' | 'restore' | 'impersonate') => {
        setBusyId(id);
        setError(null);
        try {
            const res = await axios.post(`/api/admin/users/${id}/${kind}`);
            if (kind === 'impersonate') {
                window.location.href = '/dashboard';
                return;
            }
            fetchUsers();
            // Optional toast: re-use flash later. For now silent on success.
            void res;
        } catch (e: unknown) {
            const msg = (e && typeof e === 'object' && 'response' in e
                ? (e as { response?: { data?: { message?: string } } }).response?.data?.message
                : null) ?? t('admin.failed');
            setError(msg);
        } finally {
            setBusyId(null);
        }
    };

    const locale = undefined; // browser default digits, as before
    const num = (v: number | undefined) => (v === undefined ? null : v.toLocaleString(locale));
    const rowBtn = 'h-8 rounded-lg border px-3 text-[12px] font-medium transition-colors disabled:opacity-50';
    const th = 'px-4 py-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.5px] text-carbon-500';

    const SOON = [
        { key: 'customers',  icon: Building2 },
        { key: 'plans',      icon: CreditCard },
        { key: 'aiRegistry', icon: Cpu },
        { key: 'aiUsage',    icon: Gauge },
        { key: 'prompts',    icon: BookOpen },
        { key: 'legal',      icon: FileText },
        { key: 'logs',       icon: ScrollText },
        { key: 'settings',   icon: Settings2 },
    ];

    return (
        <AppLayout>
            <Head title={t('admin.title')} />

            <div className="mx-auto flex max-w-[1200px] flex-col gap-6">
                <PageHeader className="mb-0" eyebrow={t('page.eyebrow.admin')} title={t('admin.title')} subtitle={t('admin.sub')} />

                <div className="grid grid-cols-2 gap-3.5 md:grid-cols-5">
                    <KpiCard label={t('admin.stat.users')}  value={num(stats?.users)}         icon={Users}         accent="pulse" />
                    <KpiCard label={t('admin.stat.orgs')}   value={num(stats?.organizations)} icon={Building2}     accent="blaze" />
                    <KpiCard label={t('admin.stat.posts')}  value={num(stats?.posts)}         icon={FileText}      accent="info" />
                    <KpiCard label={t('admin.stat.today')}  value={num(stats?.posts_today)}   icon={CalendarCheck} accent="success" />
                    <KpiCard label={t('admin.stat.errors')} value={num(stats?.errors)}        icon={AlertTriangle} accent="error" />
                </div>

                {error && (
                    <div dir="auto" className="rounded-xl border border-error-border bg-error-bg px-4 py-3 text-[13px] text-error">
                        {error}
                    </div>
                )}

                <section className="overflow-hidden rounded-2xl border border-carbon-200 bg-card">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-carbon-100 px-5 py-4">
                        <h2 className="flex items-center gap-2 text-body font-bold text-carbon-900">
                            {t('admin.users')}
                            <span className="rounded-full bg-carbon-100 px-2 py-0.5 font-mono text-[11px] font-medium text-carbon-500">{num(meta.total)}</span>
                        </h2>
                        <div className="relative w-full sm:w-[300px]">
                            <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" />
                            <input
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                                onKeyDown={e => { if (e.key === 'Enter') fetchUsers(); }}
                                placeholder={t('admin.search')}
                                className="h-9 w-full rounded-lg border border-carbon-200 bg-card pe-3 ps-9 text-[13px] text-carbon-900 outline-none transition placeholder:text-carbon-400 focus:border-carbon-400 focus:ring-2 focus:ring-carbon-900/5"
                            />
                        </div>
                    </div>

                    <div className="overflow-x-auto">
                        <table className="w-full text-[13px]">
                            <thead>
                                <tr className="border-b border-carbon-100 bg-carbon-50">
                                    <th className={cn(th, 'text-start')}>{t('admin.col.user')}</th>
                                    <th className={cn(th, 'text-start')}>{t('admin.col.orgs')}</th>
                                    <th className={cn(th, 'text-start')}>{t('admin.col.verified')}</th>
                                    <th className={cn(th, 'text-start')}>{t('admin.col.joined')}</th>
                                    <th className={cn(th, 'text-end')}>{t('admin.col.actions')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading && (
                                    <tr><td colSpan={5} className="py-6 text-center text-carbon-500">{t('admin.loading')}</td></tr>
                                )}
                                {!loading && users.length === 0 && (
                                    <tr><td colSpan={5} className="py-6 text-center text-carbon-500">{t('admin.noUsers')}</td></tr>
                                )}
                                {users.map(u => (
                                    <tr key={u.id} className={cn('border-b border-carbon-100 last:border-0 hover:bg-carbon-50/60', u.deleted_at && 'opacity-50')}>
                                        <td className="px-4 py-3">
                                            <div className="flex items-center gap-3">
                                                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-carbon-100 text-[12px] font-semibold text-carbon-600">
                                                    {u.name?.[0]?.toUpperCase() ?? '?'}
                                                </span>
                                                <div className="flex min-w-0 flex-col">
                                                    <span className="flex items-center gap-1.5 font-medium text-carbon-900">
                                                        <bdi>{u.name}</bdi>
                                                        {u.isSuperAdmin && <span className="rounded bg-pulse-500/10 px-1.5 py-px text-[10px] font-semibold text-pulse-600">{t('admin.badge')}</span>}
                                                    </span>
                                                    <span className="truncate text-[12px] text-carbon-500"><bdi>{u.email}</bdi></span>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 tabular-nums text-carbon-900">{num(u.organizations_count)}</td>
                                        <td className="px-4 py-3">
                                            {u.email_verified_at
                                                ? <span className="inline-grid size-5 place-items-center rounded-full bg-success-bg text-[11px] text-success">✓</span>
                                                : <span className="text-carbon-400">—</span>}
                                        </td>
                                        <td className="px-4 py-3 text-carbon-500">
                                            {u.created_at ? new Date(u.created_at).toLocaleDateString(locale) : '—'}
                                        </td>
                                        <td className="px-4 py-3 text-end">
                                            <div className="inline-flex gap-2">
                                                {!u.isSuperAdmin && !u.deleted_at && (
                                                    <button
                                                        onClick={() => action(u.id, 'impersonate')}
                                                        disabled={busyId === u.id}
                                                        className={cn(rowBtn, 'border-carbon-200 text-carbon-700 hover:bg-carbon-50 hover:text-carbon-900')}
                                                    >
                                                        {t('admin.impersonate')}
                                                    </button>
                                                )}
                                                {!u.deleted_at && !u.isSuperAdmin && (
                                                    <button
                                                        onClick={() => action(u.id, 'disable')}
                                                        disabled={busyId === u.id}
                                                        className={cn(rowBtn, 'border-error-border text-error hover:bg-error-bg')}
                                                    >
                                                        {t('admin.disable')}
                                                    </button>
                                                )}
                                                {u.deleted_at && (
                                                    <button
                                                        onClick={() => action(u.id, 'restore')}
                                                        disabled={busyId === u.id}
                                                        className={cn(rowBtn, 'border-success-border text-success hover:bg-success-bg')}
                                                    >
                                                        {t('admin.restore')}
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {meta.last > 1 && (
                        <p className="border-t border-carbon-100 px-5 py-3 text-[12px] text-carbon-500">
                            {t('admin.page').replace(':page', String(meta.page)).replace(':last', String(meta.last))}
                        </p>
                    )}
                </section>

                {/* Sections from the new MayaOS admin that have no backend here yet. */}
                {SHOW_COMING_SOON && (
                <section>
                    <div className="mb-3.5 flex items-center gap-2">
                        <h2 className="text-body font-bold text-carbon-900">{t('admin.more')}</h2>
                        <span className="rounded-full border border-carbon-200 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.5px] text-carbon-500">{t('soon.badge')}</span>
                    </div>
                    <p className="-mt-2 mb-4 text-[13px] text-carbon-500">{t('admin.moreSub')}</p>
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                        {SOON.map(({ key, icon: Icon }) => (
                            <div key={key} aria-disabled="true" className="flex items-center gap-3 rounded-xl border border-dashed border-carbon-300 bg-card px-4 py-3.5 text-carbon-500">
                                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-carbon-100 text-carbon-500"><Icon size={16} /></span>
                                <span className="text-[13px] font-medium">{t(`admin.soon.${key}`)}</span>
                            </div>
                        ))}
                    </div>
                </section>
                )}
            </div>
        </AppLayout>
    );
}
