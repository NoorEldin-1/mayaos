import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePage, router } from '@/lib/inertia';
import { X } from 'lucide-react';
import AskBar from './AskBar';
import SideMenu, { BrandLogo, MenuToggle } from './SideMenu';
import NoticeStrip from './NoticeStrip';
import { PlanStrip } from './LockedSection';
import TopMenu from './TopMenu';
import Modal from '@components/UI/Modal';
import Toast from '@components/UI/Toast';
import { PageProps } from '@/Types';
import { useToastStore } from '@stores/useToastStore';
import { useSidebarStore } from '@stores/useSidebarStore';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';

interface Props {
    children: ReactNode;
    /** Replace the padded, scrolling main area — e.g. 'overflow-hidden p-0' for
     *  full-bleed pages (Inbox) that manage their own scroll regions. */
    mainClassName?: string;
}

const NEW_PASSWORD_SHOWN_KEY = 'kha.newAccountPasswordShown';
const RAIL_SCROLL_KEY = 'kha.railScrollTop';

/**
 * Right after OTP signup the account has a generated password: show it once, and keep it on
 * screen long enough to be written down. The layouts mount again on every page, so the
 * "already shown" mark lives in sessionStorage.
 */
export function useNewPassword() {
    const { flash } = usePage<PageProps>().props;
    const { t } = useTranslation();
    const showToast = useToastStore(s => s.show);
    useEffect(() => {
        const password = flash?.new_account_password;
        if (!password || sessionStorage.getItem(NEW_PASSWORD_SHOWN_KEY) === password) return;
        sessionStorage.setItem(NEW_PASSWORD_SHOWN_KEY, password);

        showToast(
            t('auth.accountCreatedToast').replace(':password', password),
            'success',
            { duration: 0, link: { href: '/profile#security', label: t('auth.accountCreatedProfile') } },
        );
    }, [flash?.new_account_password]);
}

/**
 * MayaOS app shell: the sections at the side (wide or narrow on a desktop, a drawer below `lg`),
 * a top bar, the page between two quiet lights, and the agent to ask at the bottom.
 */
export default function AppLayout({ children, mainClassName }: Props) {
    const page = usePage<PageProps>();
    const pageUrl = page.url;
    const { t } = useTranslation();
    const collapsed = useSidebarStore(s => s.collapsed);
    const [drawerOpen, setDrawerOpen] = useState(false);

    useNewPassword();

    // Close the mobile drawer after any navigation, and on Escape.
    useEffect(() => setDrawerOpen(false), [pageUrl]);
    useEffect(() => {
        if (!drawerOpen) return;
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawerOpen(false);
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [drawerOpen]);

    // Pages render their own AppLayout, so the sidebar is rebuilt on every visit, which
    // would snap its scroll back to the top. Restore it before paint so no jump is visible.
    const railRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const rail = railRef.current;
        if (!rail) return;
        const saved = Number(sessionStorage.getItem(RAIL_SCROLL_KEY));
        if (saved > 0) rail.scrollTop = saved;
        const onScroll = () => sessionStorage.setItem(RAIL_SCROLL_KEY, String(rail.scrollTop));
        rail.addEventListener('scroll', onScroll, { passive: true });
        return () => rail.removeEventListener('scroll', onScroll);
    }, []);

    const stopImpersonating = () => {
        import('axios').then(({ default: axios }) => {
            axios.post('/api/admin/stop-impersonation')
                .then(() => router.visit('/admin'))
                .catch(() => router.visit('/dashboard'));
        });
    };


    return (
        <div className="app-lights flex h-[100dvh] w-screen overflow-hidden bg-carbon-50 font-sans text-carbon-900">
            <a href="#content" onClick={(e) => { e.preventDefault(); document.getElementById('content')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[70] focus:rounded-lg focus:bg-carbon-900 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-carbon-0">
                {t('shell.skip')}
            </a>
            {/* ───── Desktop sidebar ───── */}
            <aside
                className={cn(
                    'hidden shrink-0 flex-col border-e border-carbon-200 bg-glass transition-[width] duration-200 motion-reduce:transition-none lg:flex',
                    collapsed ? 'w-[72px]' : 'w-[236px]',
                )}
            >
                <div className={cn('flex shrink-0 items-center', collapsed ? 'flex-col gap-3 pb-1 pt-4' : 'h-16 justify-between pe-3 ps-5')}>
                    <BrandLogo size={32} showName={!collapsed} />
                    <MenuToggle />
                </div>
                <div ref={railRef} className="scrollbar-custom min-h-0 flex-1 overflow-y-auto overflow-x-hidden pt-2">
                    <SideMenu />
                </div>
            </aside>

            {/* ───── Mobile drawer ───── */}
            {drawerOpen && (
                <div className="fixed inset-0 z-50 lg:hidden">
                    <button type="button" aria-label={t('shell.closeMenu')} onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-black/40 animate-in fade-in-0" />
                    <aside className="absolute inset-y-0 start-0 flex w-64 flex-col border-e border-carbon-200 bg-carbon-0 shadow-modal animate-in slide-in-from-left rtl:slide-in-from-right duration-200">
                        <div className="flex h-16 shrink-0 items-center justify-between border-b border-carbon-100 px-5">
                            <BrandLogo size={28} showName />
                            <button type="button" onClick={() => setDrawerOpen(false)} aria-label={t('shell.closeMenu')} className="rounded-md p-1.5 text-carbon-500 hover:bg-carbon-100">
                                <X size={18} />
                            </button>
                        </div>
                        <div className="scrollbar-custom min-h-0 flex-1 overflow-y-auto pt-3">
                            <SideMenu collapsed={false} />
                        </div>
                    </aside>
                </div>
            )}

            {/* ───── Main column ───── */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <TopMenu onMenuClick={() => setDrawerOpen(true)} onStopImpersonating={stopImpersonating} />
                <NoticeStrip />
                <PlanStrip />
                <main id="content" tabIndex={-1} className={cn('scrollbar-custom relative flex-1 outline-none overflow-y-auto p-4 sm:p-6 lg:px-8', mainClassName)}>
                    {children}
                </main>
                <AskBar />
            </div>

            <Modal />
            <Toast />
        </div>
    );
}
