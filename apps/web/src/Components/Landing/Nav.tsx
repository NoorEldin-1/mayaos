import { useWindow } from '@components/UI/Window';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { Link, usePage } from '@/lib/inertia';
import { ChevronDown, Menu, X } from 'lucide-react';
import Logo from '@components/Brand/Logo';
import { MarketingButton } from '@components/Marketing/primitives';
import ThemeLangSwitcher from '@components/UI/ThemeLangSwitcher';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { NAV_GROUPS, NAV_LINKS } from './siteNav';

/**
 * Public-site top navigation: fixed, turns to glass once the page scrolls,
 * hover/click dropdowns on desktop and a side sheet on mobile.
 * Renders its own 64px spacer, so pages don't need top padding.
 */
export default function Nav() {
    const { t } = useTranslation();
    const { url } = usePage();
    const currentPath = url.split(/[?#]/)[0];

    const [scrolled, setScrolled] = useState(false);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [openMenu, setOpenMenu] = useState<string | null>(null);

    useEffect(() => {
        const onScroll = () => setScrolled(window.scrollY > 8);
        onScroll();
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, []);

    // Lock page scroll while the mobile sheet is open.
    useEffect(() => {
        document.body.style.overflow = mobileOpen ? 'hidden' : '';
        return () => { document.body.style.overflow = ''; };
    }, [mobileOpen]);

    // Close menus on Escape.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { setOpenMenu(null); setMobileOpen(false); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const isActive = (href: string) =>
        href === '/' ? currentPath === '/' : currentPath === href || currentPath.startsWith(href + '/');
    const groupActive = (hrefs: string[]) => hrefs.some(isActive);

    return (
        <>
            <header
                className={cn(
                    'fixed inset-x-0 top-0 z-[100] transition-all duration-300',
                    scrolled
                        ? 'border-b border-carbon-200 bg-card/80 backdrop-blur-xl backdrop-saturate-150'
                        : 'border-b border-transparent',
                )}
            >
                <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 lg:px-8">
                    <Logo size="sm" href="/" className="shrink-0" />

                    {/* desktop links */}
                    <nav className="hidden items-center gap-1 text-body-sm lg:flex">
                        {NAV_LINKS.map(l => (
                            <Link
                                key={l.href}
                                href={l.href}
                                className={cn(
                                    'rounded-lg px-3 py-2 font-medium transition-colors',
                                    isActive(l.href) ? 'text-carbon-900' : 'text-carbon-500 hover:text-carbon-900',
                                )}
                            >
                                {t(l.labelKey)}
                            </Link>
                        ))}
                        {NAV_GROUPS.map(g => {
                            const open = openMenu === g.labelKey;
                            return (
                                <div
                                    key={g.labelKey}
                                    className="relative"
                                    onMouseEnter={() => setOpenMenu(g.labelKey)}
                                    onMouseLeave={() => setOpenMenu(m => (m === g.labelKey ? null : m))}
                                >
                                    <button
                                        type="button"
                                        className={cn(
                                            'inline-flex items-center gap-1 rounded-lg px-3 py-2 font-medium transition-colors',
                                            groupActive(g.items.map(i => i.href)) ? 'text-carbon-900' : 'text-carbon-500 hover:text-carbon-900',
                                        )}
                                        aria-haspopup="true"
                                        aria-expanded={open}
                                        onClick={() => setOpenMenu(m => (m === g.labelKey ? null : g.labelKey))}
                                    >
                                        {t(g.labelKey)}
                                        <ChevronDown size={14} className={cn('transition-transform', open && 'rotate-180')} />
                                    </button>
                                    {open && (
                                        <div className="absolute start-0 top-full w-56 pt-2">
                                            <div className="animate-in fade-in-0 zoom-in-95 rounded-2xl border border-carbon-200 bg-card p-2 shadow-card-hover duration-150">
                                                {g.items.map(it => (
                                                    <Link
                                                        key={it.href}
                                                        href={it.href}
                                                        onClick={() => setOpenMenu(null)}
                                                        className={cn(
                                                            'block rounded-lg px-3 py-2 text-body-sm transition-colors hover:bg-carbon-100 hover:text-carbon-900',
                                                            isActive(it.href) ? 'bg-carbon-100 text-carbon-900' : 'text-carbon-600',
                                                        )}
                                                    >
                                                        {t(it.labelKey)}
                                                    </Link>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </nav>

                    {/* actions */}
                    <div className="flex items-center gap-2">
                        <ThemeLangSwitcher variant="landing" className="hidden sm:flex" />
                        <Link
                            href="/login"
                            className="hidden h-9 items-center px-3 text-body-sm font-medium text-carbon-600 transition-colors hover:text-carbon-900 sm:inline-flex"
                        >
                            {t('nav.login')}
                        </Link>
                        <MarketingButton href="/register" size="sm" className="hidden sm:inline-flex">
                            {t('kha.nav.start')}
                        </MarketingButton>
                        <button
                            type="button"
                            className="grid size-9 place-items-center rounded-lg border border-carbon-200 text-carbon-700 lg:hidden"
                            aria-label={t('site.nav.open')}
                            aria-expanded={mobileOpen}
                            onClick={() => setMobileOpen(true)}
                        >
                            <Menu size={20} />
                        </button>
                    </div>
                </div>
            </header>

            {/* spacer for the fixed header */}
            <div className="h-16" aria-hidden />

            {/* mobile sheet */}
            {mobileOpen && <MobileMenu onLeave={() => setMobileOpen(false)}>
                    <div className="absolute inset-y-0 end-0 flex w-80 max-w-[85vw] flex-col gap-1 overflow-y-auto border-s border-carbon-200 bg-card p-6 shadow-modal animate-in slide-in-from-right rtl:slide-in-from-left duration-200">
                        <div className="mb-2 flex items-center justify-between">
                            <Logo size="sm" href="/" />
                            <button
                                type="button"
                                className="grid size-9 place-items-center rounded-lg border border-carbon-200 text-carbon-700"
                                aria-label={t('site.nav.close')}
                                onClick={() => setMobileOpen(false)}
                            >
                                <X size={18} />
                            </button>
                        </div>
                        {NAV_LINKS.map(l => (
                            <Link
                                key={l.href}
                                href={l.href}
                                onClick={() => setMobileOpen(false)}
                                className={cn(
                                    'rounded-lg px-3 py-3 text-body font-medium text-carbon-900 hover:bg-carbon-100',
                                    isActive(l.href) && 'bg-carbon-100',
                                )}
                            >
                                {t(l.labelKey)}
                            </Link>
                        ))}
                        {NAV_GROUPS.map(g => (
                            <div key={g.labelKey} className="mt-2">
                                <p className="px-3 pb-1 pt-2 font-mono text-caption font-semibold uppercase tracking-[1.4px] text-carbon-400">
                                    {t(g.labelKey)}
                                </p>
                                {g.items.map(it => (
                                    <Link
                                        key={it.href}
                                        href={it.href}
                                        onClick={() => setMobileOpen(false)}
                                        className="block rounded-lg px-3 py-2 text-body-sm text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900"
                                    >
                                        {t(it.labelKey)}
                                    </Link>
                                ))}
                            </div>
                        ))}
                        <div className="mt-4 flex flex-col gap-2 border-t border-carbon-200 pt-4">
                            <ThemeLangSwitcher variant="landing" className="mb-2 justify-center" />
                            <MarketingButton href="/login" variant="outline" full>{t('nav.login')}</MarketingButton>
                            <MarketingButton href="/register" full>{t('kha.nav.start')}</MarketingButton>
                        </div>
                    </div>
            </MobileMenu>}
        </>
    );
}

function MobileMenu({ onLeave, children }: { onLeave: () => void; children: ReactNode }) {
    const { lang } = useTranslation();
    const box = useRef<HTMLDivElement>(null);
    useWindow(box, { onLeave, onGone: onLeave });
    return (
        <div ref={box} tabIndex={-1} className="fixed inset-0 z-[110] outline-none lg:hidden" role="dialog" aria-modal="true" aria-label={lang === 'ar' ? 'القائمة' : 'Menu'}>
            <div className="absolute inset-0 bg-ink/60 backdrop-blur-[3px]" onClick={onLeave} />
            {children}
        </div>
    );
}
