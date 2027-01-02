'use client';

import { Select } from '@components/Controls';
import { type ReactNode, useEffect, useState } from 'react';
import { Head } from '@/lib/inertia';
import axios from 'axios';
import {
    AlertTriangle, Building2, CalendarCheck, FileText, Search, Users,
} from 'lucide-react';
import AppLayout from '@components/Layout/AppLayout';
import PageHeader from '@components/UI/PageHeader';
import Tabs from '@components/UI/Tabs';
import KpiCard from '@components/UI/KpiCard';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import Licenses, { LicenseKeys } from '@/modules/admin/licenses';
import Tenants, { Pager, ROLES, useEnter } from '@/modules/admin/tenants';
import Connections from '@/modules/admin/connections';
import { Activity, AgentActivity } from '@/modules/admin/feeds';
import Libraries from '@/modules/admin/libraries';
import Overview from '@/modules/admin/overview';
import { AiUse, AuditLog, LegalRoom, Models, Plans, PlatformSettings, Prompts } from '@/modules/admin/rooms';
import { inputClass, useWords, Words } from '@/modules/kit';

interface Stats {
    users:         number;
    organizations: number;
    posts:         number;
    posts_today:   number;
    errors:        number;
    verified:      number;
    active:        number;
    admins:        number;
}

interface AdminUser {
    id:                  string;
    name:                string;
    email:               string;
    isSuperAdmin:        boolean;
    email_verified_at:   string | null;
    organizations_count: number;
    role:                string | null;
    workspace:           { id: string; name: string } | null;
    last_login_at:       string | null;
    created_at:          string | null;
    deleted_at:          string | null;
}

interface UsersPage {
    data:         AdminUser[];
    current_page: number;
    last_page:    number;
    total:        number;
}

type Go = (room: string, id?: string) => void;
const ROOMS: { key: string; label: Words; Room: (props: { go: Go; id?: string }) => ReactNode }[] = [
    { key: 'overview', label: ['Overview', 'نظرة عامة'], Room: Overview },
    { key: 'users', label: ['Users', 'المستخدمون'], Room: UserList },
    { key: 'tenants', label: ['Customers', 'العملاء'], Room: Tenants },
    { key: 'plans', label: ['Plans and prices', 'الباقات والأسعار'], Room: Plans },
    { key: 'licenses', label: ['Licenses', 'التراخيص'], Room: Licenses },
    { key: 'keys', label: ['License keys', 'مفاتيح التراخيص'], Room: LicenseKeys },
    { key: 'models', label: ['AI models', 'نماذج الذكاء الاصطناعي'], Room: Models },
    { key: 'usage', label: ['AI costs', 'تكاليف الذكاء الاصطناعي'], Room: AiUse },
    { key: 'libraries', label: ['Workspace instructions', 'تعليمات المساحات'], Room: Libraries },
    { key: 'connections', label: ['Connections', 'الحسابات المتصلة'], Room: Connections },
    { key: 'prompts', label: ['Prompt library', 'مكتبة الطلبات'], Room: Prompts },
    { key: 'legal', label: ['Legal library', 'المكتبة القانونية'], Room: LegalRoom },
    { key: 'activity', label: ['Activity', 'النشاط'], Room: Activity },
    { key: 'agent', label: ['Agent activity', 'نشاط الوكيل'], Room: AgentActivity },
    { key: 'log', label: ['Audit log', 'سجل الإجراءات'], Room: AuditLog },
    { key: 'settings', label: ['Settings', 'الإعدادات'], Room: PlatformSettings },
];

export default function Admin() {
    const { t } = useTranslation();
    const { say } = useWords();
    // "#tenants/<id>" opens one workspace.
    const read = (): [string, string | undefined] => {
        const [key, id] = window.location.hash.slice(1).split('/');
        return ROOMS.some(r => r.key === key) ? [key, id] : [window.location.pathname.endsWith('/users') ? 'users' : 'overview', undefined];
    };
    const [[room, id], setRoom] = useState(read);
    useEffect(() => {
        const onHash = () => setRoom(read());
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);
    const go: Go = (key, at) => { history.replaceState(null, '', `#${key}${at ? `/${at}` : ''}`); setRoom([key, at]); };
    const { Room } = ROOMS.find(r => r.key === room)!;
    return (
        <AppLayout>
            <Head title={t('admin.title')} />
            <div className="mx-auto max-w-[1200px] break-words">
                <PageHeader eyebrow={t('page.eyebrow.admin')} title={t('admin.title')} subtitle={t('admin.sub')} />
                <Tabs tabs={ROOMS.map(r => ({ key: r.key, label: say(r.label) }))} active={room} onChange={(key) => go(key)} ariaLabel={t('admin.title')} />
                <Room key={`${room}/${id ?? ''}`} go={go} id={id} />
            </div>
        </AppLayout>
    );
}

function UserList({ go }: { go: Go }) {
    const { t } = useTranslation();
    const { tr, label, day, say } = useWords();
    const enter = useEnter();
    const [role, setRole] = useState('');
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

    const fetchUsers = (q: string = query, page = 1) => {
        setLoad(true);
        axios.get<UsersPage>('/api/admin/users', { params: { q, page, ...(role ? { role } : {}) } })
            .then(r => {
                setUsers(r.data.data);
                setMeta({ page: r.data.current_page, last: r.data.last_page, total: r.data.total });
            })
            .catch(() => setUsers([]))
            .finally(() => setLoad(false));
    };

    useEffect(fetchStats, []);
    useEffect(() => fetchUsers(), [role]);

    const action = async (id: string, kind: 'disable' | 'restore') => {
        setBusyId(id);
        setError(null);
        try {
            const res = await axios.post(`/api/admin/users/${id}/${kind}`);
            fetchUsers(query, meta.page);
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

    return (
            <div className="flex flex-col gap-6">
                <p className="text-body-sm text-carbon-600">{stats && tr(`${stats.verified} verified · ${stats.active} signed in this month · ${stats.admins} platform admins`, `${stats.verified} بريد مؤكد · ${stats.active} دخلوا هذا الشهر · ${stats.admins} مدير منصة`)}</p>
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
                        <Select aria-label={tr('Role', 'الدور')} value={role} onChange={e => setRole(e.target.value)} className={cn(inputClass, 'h-9 w-auto')}><option value="">{tr('Role: all', 'الدور: الكل')}</option>{ROLES.map(([v, w]) => <option key={v} value={v}>{say(w)}</option>)}<option value="platform">{tr('Platform admin', 'مدير المنصة')}</option></Select>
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
                                                        {u.isSuperAdmin && <span className="rounded bg-pulse-500/10 px-1.5 py-px text-[10px] font-semibold text-brand">{t('admin.badge')}</span>}
                                                    </span>
                                                    <span className="truncate text-[12px] text-carbon-500"><bdi>{u.email}</bdi></span>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 text-carbon-900">{u.workspace ? <><button type="button" onClick={() => go('tenants', u.workspace!.id)} className="block max-w-48 truncate text-start underline-offset-2 hover:underline"><bdi>{u.workspace.name}</bdi></button><span className="text-[12px] text-carbon-500">{label(ROLES, u.role)}{u.organizations_count > 1 && ` · +${num(u.organizations_count - 1)}`}</span></> : '—'}</td>
                                        <td className="px-4 py-3">
                                            {u.email_verified_at
                                                ? <span className="inline-grid size-5 place-items-center rounded-full bg-success-bg text-[11px] text-success">✓</span>
                                                : <span className="text-carbon-400">—</span>}
                                        </td>
                                        <td className="px-4 py-3 text-carbon-500">
                                            {day(u.created_at)}<span className="block text-[12px]">{tr('Last here', 'آخر دخول')} {day(u.last_login_at)}</span>
                                        </td>
                                        <td className="px-4 py-3 text-end">
                                            <div className="inline-flex gap-2">
                                                {!u.isSuperAdmin && !u.deleted_at && (
                                                    <button
                                                        onClick={() => enter(`/api/admin/users/${u.id}/impersonate`, u.name)}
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

                    {meta.last > 1 && <div className="border-t border-carbon-100 px-5 py-3"><Pager page={meta.page} last={meta.last} onChange={page => fetchUsers(query, page)} /></div>}
                </section>
            </div>
    );
}
