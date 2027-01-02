import { signOut } from '@/lib/leave';
import { useEffect, useRef, useState } from 'react';
import { Link, usePage } from '@/lib/inertia';
import { Bot, Building2, ChevronDown, CircleUser, CreditCard, LogOut, Menu, Settings as SettingsIcon, Shield, ShieldOff } from 'lucide-react';
import { PageProps } from '@/Types';
import { useAgent } from '@stores/useAgent';
import Palette from './Palette';
import NotificationBell from './NotificationBell';
import UsageGauge from './UsageGauge';
import ThemeLangSwitcher from '@components/UI/ThemeLangSwitcher';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';

export default function TopMenu({ onMenuClick, onStopImpersonating }: { onMenuClick?: () => void; onStopImpersonating?: () => void }) {
    const { props: { auth, organization, impersonating, agent }, url } = usePage<PageProps>();
    const talking = useAgent((s) => s.open);
    const { t, lang } = useTranslation();
    const user = auth.user;
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const onOutside = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
        document.addEventListener('mousedown', onOutside);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onOutside); document.removeEventListener('keydown', onKey); };
    }, [open]);

    const menuItem = 'flex w-full items-center gap-2.5 px-3.5 py-2 text-start text-sm text-carbon-900 hover:bg-carbon-50';

    return (
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-carbon-200 bg-glass px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
                {onMenuClick && (
                    <button
                        type="button"
                        onClick={onMenuClick}
                        aria-label={t('shell.openMenu')}
                        className="flex items-center justify-center rounded-md p-1.5 text-carbon-600 hover:bg-carbon-100 lg:hidden"
                    >
                        <Menu size={20} />
                    </button>
                )}
                {organization?.name && (
                    <span className="hidden min-w-0 items-center gap-2 text-body-sm md:flex">
                        <Building2 size={15} className="shrink-0 text-carbon-400" />
                        <span dir="auto" className="truncate font-medium text-carbon-900">{organization.name}</span>
                        {organization.subscription_tier && (
                            <span className="shrink-0 rounded-full bg-pulse-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-brand dark:bg-pulse-500/10 dark:text-pulse-300">
                                {organization.subscription_tier}
                            </span>
                        )}
                    </span>
                )}
                {impersonating && (
                    <button
                        type="button"
                        onClick={onStopImpersonating}
                        title={t('shell.stopImpersonating')}
                        className="flex min-w-0 items-center gap-2 rounded-md border border-warning-border bg-warning-bg px-3 py-1.5 text-xs font-semibold text-warning"
                    >
                        <ShieldOff size={14} className="shrink-0" />
                        <span className="hidden truncate sm:inline">{t('shell.impersonating')} <bdi>{user?.email}</bdi> · {t('shell.stopImpersonating')}</span>
                    </button>
                )}
            </div>

            {user && (
                <div className="flex shrink-0 items-center gap-1">
                    <Palette />
                    <UsageGauge />
                    {agent && !/^\/(ai-agent|admin)\b/.test(url) && (
                        <button type="button" onClick={() => useAgent.setState({ open: !talking })} aria-expanded={talking} aria-label={t('shell.agent')} title={t('shell.agent')} className={cn('flex size-9 items-center justify-center rounded-md text-carbon-600 transition-colors hover:bg-carbon-100 hover:text-carbon-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30', talking && 'bg-carbon-100 text-carbon-900')}>
                            <Bot size={18} />
                        </button>
                    )}
                    <ThemeLangSwitcher variant="app" />
                    <NotificationBell />
                    <div ref={ref} className="relative">
                        <button
                            type="button"
                            onClick={() => setOpen(v => !v)}
                            aria-haspopup="menu"
                            aria-expanded={open}
                            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-body-sm text-carbon-900 hover:bg-carbon-100"
                        >
                            {auth.picture
                                ? <img src={auth.picture} alt="" width={28} height={28} className="size-7 shrink-0 rounded-full object-cover" />
                                : <span className="flex size-7 items-center justify-center rounded-full bg-pulse-600 text-xs font-semibold text-white">{user.name?.charAt(0).toUpperCase() || 'U'}</span>}
                            <span dir="auto" className="hidden max-w-[160px] truncate font-medium sm:inline">{user.name}</span>
                            <ChevronDown size={15} className="text-carbon-400" />
                        </button>

                        {open && (
                            <div role="menu" className="absolute end-0 top-11 z-30 w-56 overflow-hidden rounded-lg border border-carbon-200 bg-card py-1 shadow-card-hover animate-in fade-in-0 zoom-in-95 duration-150">
                                <div className="border-b border-carbon-100 px-3.5 py-2">
                                    <p dir="auto" className="truncate text-sm font-medium text-carbon-900">{user.name}</p>
                                    <p dir="auto" className="truncate text-xs text-carbon-500">{user.email}</p>
                                </div>
                                <Link href="/profile" onClick={() => setOpen(false)} className={menuItem} role="menuitem">
                                    <CircleUser size={15} className="text-carbon-500" /> {t('app.profile')}
                                </Link>
                                <Link href="/billing" onClick={() => setOpen(false)} className={menuItem} role="menuitem">
                                    <CreditCard size={15} className="text-carbon-500" /> {t('app.billing')}
                                </Link>
                                <Link href="/settings" onClick={() => setOpen(false)} className={menuItem} role="menuitem">
                                    <SettingsIcon size={15} className="text-carbon-500" /> {t('app.settings')}
                                </Link>
                                {user.isSuperAdmin && (
                                    <Link href="/admin" onClick={() => setOpen(false)} className={menuItem} role="menuitem">
                                        <Shield size={15} className="text-carbon-500" /> {t('shell.admin')}
                                    </Link>
                                )}
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => { setOpen(false); void signOut(lang === 'ar'); }}
                                    className="flex w-full items-center gap-2.5 border-t border-carbon-100 px-3.5 py-2 text-start text-sm text-error hover:bg-error-bg"
                                >
                                    <LogOut size={15} /> {t('app.signOut')}
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </header>
    );
}
