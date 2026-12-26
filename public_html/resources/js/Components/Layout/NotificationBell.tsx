import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { router, usePage } from '@inertiajs/react';
import axios from 'axios';
import { Bell, Check } from 'lucide-react';
import { type Notif, typeMeta, timeAgo as fmtAgo } from './notifications';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';

export default function NotificationBell() {
    const page  = usePage<PageProps>();
    const user  = page.props.auth?.user;
    const { t } = useTranslation();
    const [items, setItems]   = useState<Notif[]>([]);
    const [unread, setUnread] = useState(0);
    const [open, setOpen]     = useState(false);
    const [coords, setCoords] = useState<{ top: number; end: number }>({ top: 0, end: 0 });
    const bellRef     = useRef<HTMLButtonElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const timeAgo = (iso: string) => fmtAgo(iso, t);

    // Initial load
    useEffect(() => {
        if (!user?.id) return;
        axios.get('/api/notifications', { params: { limit: 10 } })
            .then(r => {
                setItems(r.data.items);
                setUnread(r.data.unread_count);
            })
            .catch(() => { /* silent */ });
    }, [user?.id]);

    // Realtime: new notifications arrive on the user's private channel.
    useEffect(() => {
        if (!user?.id || !window.Echo) return;

        const channel = window.Echo.private(`user.${user.id}`);
        channel.listen('.NotificationCreated', (e: Notif) => {
            setItems(prev => [e, ...prev].slice(0, 20));
            setUnread(c => c + 1);
        });

        return () => {
            window.Echo.leave(`user.${user.id}`);
        };
    }, [user?.id]);

    // Close on outside click (the bell's own click toggles) and on Escape.
    useEffect(() => {
        if (!open) return;
        const onClick = (e: MouseEvent) => {
            const target = e.target as Node;
            if (dropdownRef.current?.contains(target)) return;
            if (bellRef.current?.contains(target)) return;
            setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
        document.addEventListener('mousedown', onClick);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onClick);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    // Keep the dropdown anchored under the bell on scroll / resize (LTR and RTL).
    const place = () => {
        if (!bellRef.current) return;
        const r = bellRef.current.getBoundingClientRect();
        const rtl = document.documentElement.dir === 'rtl';
        setCoords({ top: r.bottom + 8, end: rtl ? r.left : window.innerWidth - r.right });
    };
    useEffect(() => {
        if (!open) return;
        place();
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', place);
        return () => {
            window.removeEventListener('scroll', place, true);
            window.removeEventListener('resize', place);
        };
    }, [open]);

    const toggle = () => {
        if (!open) place();
        setOpen(o => !o);
    };

    const markRead = async (id: string) => {
        setItems(prev => prev.map(n => n.id === id ? { ...n, read_at: new Date().toISOString() } : n));
        setUnread(c => Math.max(0, c - 1));
        try { await axios.post(`/api/notifications/${id}/read`); } catch { /* ignore */ }
    };

    const markAll = async () => {
        setItems(prev => prev.map(n => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
        setUnread(0);
        try { await axios.post('/api/notifications/read-all'); } catch { /* ignore */ }
    };

    const onItemClick = (n: Notif) => {
        if (!n.read_at) markRead(n.id);
        if (n.url) {
            setOpen(false);
            if (n.url.startsWith('/')) router.visit(n.url);
            else window.location.href = n.url;
        }
    };

    const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

    return (
        <>
            <button
                ref={bellRef}
                type="button"
                onClick={toggle}
                aria-label={unread > 0 ? t('notif.ariaUnread').replace(':count', String(unread)) : t('notif.aria')}
                aria-haspopup="menu"
                aria-expanded={open}
                className="relative grid size-9 place-items-center rounded-md text-carbon-600 transition-colors hover:bg-carbon-100 hover:text-carbon-900"
            >
                <Bell size={18} />
                {unread > 0 && (
                    <span className="absolute -end-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-pulse-500 px-1 text-[10px] font-bold leading-none text-white">
                        {unread > 9 ? '9+' : unread}
                    </span>
                )}
            </button>

            {open && createPortal(
                <div
                    ref={dropdownRef}
                    role="menu"
                    style={{ position: 'fixed', top: coords.top, [rtl ? 'left' : 'right']: coords.end }}
                    className="z-[1000] flex max-h-[30rem] w-[22rem] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-xl border border-carbon-200 bg-card shadow-card-hover animate-in fade-in-0 zoom-in-95 duration-150"
                >
                    <div className="flex shrink-0 items-center justify-between border-b border-carbon-100 px-4 py-3">
                        <p className="text-body-sm font-bold text-carbon-900">
                            {t('notif.title')}
                            {unread > 0 && <span className="ms-1.5 text-caption font-medium text-carbon-400">{t('notif.new').replace(':count', String(unread))}</span>}
                        </p>
                        {unread > 0 && (
                            <button type="button" onClick={markAll} className="inline-flex items-center gap-1 text-caption font-semibold text-pulse-600 hover:text-pulse-700">
                                <Check size={13} strokeWidth={3} />
                                {t('notif.markAll')}
                            </button>
                        )}
                    </div>

                    <div className="flex-1 overflow-y-auto overflow-x-hidden">
                        {items.length === 0 ? (
                            <div className="px-4 py-10 text-center">
                                <span className="mx-auto grid size-10 place-items-center rounded-full bg-success-bg text-success">
                                    <Check size={18} strokeWidth={3} />
                                </span>
                                <p className="mt-3 text-body-sm font-medium text-carbon-700">{t('notif.caughtUp')}</p>
                            </div>
                        ) : items.map(n => {
                            const meta = typeMeta(n.type);
                            const Icon = meta.icon;
                            return (
                                <button
                                    key={n.id}
                                    type="button"
                                    onClick={() => onItemClick(n)}
                                    className={cn(
                                        'flex w-full items-start gap-3 border-b border-carbon-100 px-4 py-3 text-start transition-colors last:border-b-0 hover:bg-carbon-50',
                                        !n.read_at && 'bg-pulse-50/40 dark:bg-pulse-500/[0.06]',
                                    )}
                                >
                                    <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg', meta.chip)}>
                                        <Icon size={15} />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span dir="auto" className="block break-words text-body-sm leading-snug text-carbon-900 [overflow-wrap:anywhere]">{n.content}</span>
                                        <span className="mt-1 block text-caption text-carbon-400">{timeAgo(n.created_at)}</span>
                                    </span>
                                    {!n.read_at && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-pulse-500" aria-label={t('notif.unread')} />}
                                </button>
                            );
                        })}
                    </div>

                    <a
                        href="/settings#notifications"
                        onClick={() => setOpen(false)}
                        className="block shrink-0 border-t border-carbon-100 px-4 py-2.5 text-center text-caption font-semibold text-carbon-600 transition-colors hover:bg-carbon-50 hover:text-carbon-900"
                    >
                        {t('notif.settings')}
                    </a>
                </div>,
                document.body,
            )}
        </>
    );
}
