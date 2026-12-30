import { useCallback, useEffect, useState } from 'react';
import { router } from '@/lib/inertia';
import axios from 'axios';
import { BellOff, Check, Loader2, RefreshCw } from 'lucide-react';
import { type Notif, typeMeta, timeAgo } from '@components/Layout/notifications';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { localize } from '@/modules/messages';

/** Full notifications list (Marketing → Notifications): filter, mark read, open. */
export default function NotificationsPanel() {
    const { t, lang } = useTranslation();
    const [filter, setFilter]   = useState<'all' | 'unread'>('all');
    const [kind, setKind]       = useState('');
    const [kinds, setKinds]     = useState<Record<string, number>>({});
    const [items, setItems]     = useState<Notif[]>([]);
    const [unread, setUnread]   = useState(0);
    const [loading, setLoading] = useState(true);

    const load = useCallback(() => {
        setLoading(true);
        axios.get('/api/notifications', { params: { limit: 100, scope: 'marketing', kind: kind || undefined, unread: filter === 'unread' ? 1 : undefined } })
            .then(r => { setItems(r.data.items ?? []); setUnread(r.data.unread_count ?? 0); setKinds(r.data.kinds ?? {}); })
            .catch(() => setItems([]))
            .finally(() => setLoading(false));
    }, [filter, kind]);

    useEffect(() => { load(); }, [load]);

    const markRead = async (id: string) => {
        setItems(prev => prev.map(n => n.id === id ? { ...n, read_at: new Date().toISOString() } : n));
        setUnread(c => Math.max(0, c - 1));
        try { await axios.post(`/api/notifications/${id}/read`); } catch { /* ignore */ }
    };

    const markAll = async () => {
        setItems(prev => prev.map(n => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
        setUnread(0);
        try { await axios.post('/api/notifications/read-all', { scope: 'marketing' }); } catch { /* ignore */ }
    };

    const open = (n: Notif) => {
        if (!n.read_at) markRead(n.id);
        if (n.url) {
            if (n.url.startsWith('/')) router.visit(n.url);
            else window.location.href = n.url;
        }
    };

    return (
        <section className="overflow-hidden rounded-2xl border border-carbon-200 bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-carbon-100 px-5 py-4">
                <div className="min-w-0">
                    <h2 className="flex items-center gap-2 text-body font-bold text-carbon-900">
                        {t('notif.title')}
                        {unread > 0 && (
                            <span className="rounded-full bg-pulse-500 px-2 py-0.5 text-[11px] font-semibold text-white">
                                {t('notif.new').replace(':count', String(unread))}
                            </span>
                        )}
                    </h2>
                    <p className="mt-0.5 text-xs text-carbon-500">{t('notif.pageSub')}</p>
                </div>
                <div className="flex items-center gap-2">
                    <div role="tablist" className="flex gap-0.5 rounded-lg bg-carbon-100 p-0.5 text-xs font-medium">
                        {(['all', 'unread'] as const).map(f => (
                            <button
                                key={f}
                                role="tab"
                                aria-selected={filter === f}
                                onClick={() => setFilter(f)}
                                className={cn(
                                    'rounded-md px-3 py-1.5 transition-all',
                                    filter === f ? 'bg-card font-semibold text-carbon-900 shadow-sidebar-card' : 'text-carbon-500 hover:text-carbon-900',
                                )}
                            >
                                {f === 'all' ? t('notif.all') : t('notif.unread')}
                            </button>
                        ))}
                    </div>
                    <button
                        onClick={load}
                        aria-label={t('notif.refresh')}
                        title={t('notif.refresh')}
                        className="grid size-8 place-items-center rounded-lg border border-carbon-200 text-carbon-600 transition-colors hover:bg-carbon-50"
                    >
                        <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
                    </button>
                    {unread > 0 && (
                        <button
                            onClick={markAll}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-carbon-900 px-3 text-xs font-semibold text-carbon-0 transition-colors hover:bg-carbon-800"
                        >
                            <Check size={13} />
                            {t('notif.markAll')}
                        </button>
                    )}
                </div>
            </div>

            <div role="group" aria-label={t('notif.kinds')} className="flex flex-wrap gap-1.5 border-b border-carbon-100 px-5 py-3">
                {['', 'comments', 'reactions', 'mentions', 'published'].map(k => (
                    <button
                        key={k}
                        type="button"
                        aria-pressed={kind === k}
                        onClick={() => setKind(k)}
                        className={cn(
                            'rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                            kind === k ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 text-carbon-700 hover:border-carbon-400',
                        )}
                    >
                        {t(`notif.kind.${k || 'all'}`)}{k && kinds[k] ? ` (${kinds[k]})` : ''}
                    </button>
                ))}
            </div>

            {loading && items.length === 0 ? (
                <div className="flex items-center justify-center py-16 text-carbon-400"><Loader2 size={20} className="animate-spin" /></div>
            ) : items.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
                    <span className="grid size-12 place-items-center rounded-2xl bg-carbon-100 text-carbon-400"><BellOff size={20} /></span>
                    <p className="text-sm text-carbon-500">{t('notif.caughtUp')}</p>
                </div>
            ) : (
                <ul className="divide-y divide-carbon-100">
                    {items.map(n => {
                        const meta = typeMeta(n.type);
                        const Icon = meta.icon;
                        return (
                            <li key={n.id}>
                                <button
                                    onClick={() => open(n)}
                                    className={cn(
                                        'flex w-full items-start gap-3 px-5 py-3.5 text-start transition-colors hover:bg-carbon-50',
                                        !n.read_at && 'bg-pulse-50/40 dark:bg-pulse-500/[0.06]',
                                    )}
                                >
                                    <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg', meta.chip)}>
                                        <Icon size={15} />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span dir="auto" className={cn('block text-sm leading-snug', n.read_at ? 'text-carbon-600' : 'font-medium text-carbon-900')}>
                                            {localize(n.content, lang)}
                                        </span>
                                        <span className="mt-1 block text-caption text-carbon-400">{timeAgo(n.created_at, t)}</span>
                                    </span>
                                    {!n.read_at && <span aria-label={t('notif.unread')} className="mt-2 size-2 shrink-0 rounded-full bg-pulse-500" />}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}
