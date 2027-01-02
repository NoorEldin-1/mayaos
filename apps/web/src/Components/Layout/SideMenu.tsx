import { Link, usePage } from '@/lib/inertia';
import { ChevronsLeft } from 'lucide-react';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';
import { useSidebarStore } from '@stores/useSidebarStore';
import { cn } from '@/lib/utils';
import { BRAND, BRAND_LOGO_SRC } from '@/lib/brand';
import { Wordmark } from '@components/Brand/Logo';
import { useWaiting } from './useWaiting';
import { ADMIN_NAV_ITEM, PRIMARY_NAV, SECONDARY_NAV, type NavItem, type NavSection } from './nav';

/** Mark + wordmark. Rendered by AppLayout above the scrolling nav so it stays put. */
export function BrandLogo({ size = 28, showName = false }: { size?: number; showName?: boolean }) {
    return (
        <span dir="ltr" className="inline-flex min-w-0 items-center gap-2.5">
            {showName
                ? <Wordmark className="h-[26px]" />
                : <img src={BRAND_LOGO_SRC} alt={BRAND} width={size} height={size} className="shrink-0 select-none" draggable={false} style={{ width: size, height: size }} />}
        </span>
    );
}

function MenuItem({ item, active, collapsed, waits }: { item: NavItem; active: boolean; collapsed: boolean; waits?: { count: number; high: boolean } }) {
    const { t, lang } = useTranslation();
    const label = t(item.labelKey);
    const Icon = item.icon;
    const count = waits?.count ?? 0;
    const said = lang === 'ar' ? `بانتظارك: ${count}` : `waiting: ${count}`;
    return (
        <Link
            href={item.href}
            // When the label is hidden it stays available as tooltip + accessible name.
            title={collapsed ? (count ? `${label} · ${said}` : label) : undefined}
            aria-label={label} aria-description={count ? said : undefined}
            aria-current={active ? 'page' : undefined}
            className={cn(
                'relative flex h-10 w-full items-center gap-3 rounded-xl px-3 text-body-sm transition-colors',
                collapsed && 'justify-center px-0',
                active
                    ? 'bg-carbon-100 font-semibold text-carbon-900 before:absolute before:-start-3 before:bottom-2 before:top-2 before:w-[3px] before:rounded-e-full before:bg-blaze-400'
                    : 'font-normal text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900',
            )}
        >
            <span className="relative shrink-0">
                <Icon size={18} className={active ? 'text-warning' : undefined} />
                {collapsed && count > 0 && <span aria-hidden className="absolute -end-1.5 -top-1 size-2 rounded-full bg-blaze-400 ring-2 ring-carbon-0" />}
            </span>
            {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
            {!collapsed && count > 0 && <span title={said} className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-xs font-semibold leading-none tabular-nums', waits?.high ? 'bg-blaze-400 text-ink' : 'bg-carbon-200 text-carbon-700')}>{count > 99 ? '99+' : count}</span>}
        </Link>
    );
}

/** Makes the menu narrow or wide. The choice is kept. */
export function MenuToggle() {
    const { t, isRtl } = useTranslation();
    const collapsed = useSidebarStore(s => s.collapsed);
    const toggleCollapsed = useSidebarStore(s => s.toggleCollapsed);
    const label = t(collapsed ? 'app.expandMenu' : 'app.collapseMenu');
    return (
        <button type="button" onClick={toggleCollapsed} title={label} aria-label={label} aria-expanded={!collapsed} className="grid size-9 shrink-0 place-items-center rounded-xl border border-carbon-200 bg-card text-carbon-600 transition-colors hover:border-carbon-300 hover:text-carbon-900">
            {/* Points toward the edge it collapses to; flips when collapsed and in RTL. */}
            <ChevronsLeft size={17} className={cn('transition-transform', collapsed !== isRtl && 'rotate-180')} />
        </button>
    );
}

/** The sections. `collapsed` = icons only (desktop toggle); the mobile drawer always renders it expanded. */
export default function SideMenu({ collapsed: collapsedProp }: { collapsed?: boolean }) {
    const { url, props } = usePage<PageProps>();
    const { t } = useTranslation();
    const storeCollapsed = useSidebarStore(s => s.collapsed);
    const waiting = useWaiting();
    const collapsed = collapsedProp ?? storeCollapsed;
    const path = url.split(/[?#]/)[0];

    const isActive = (href: string) => path === href || path.startsWith(href + '/');
    const draw = (item: NavItem) => <MenuItem key={item.href} item={item} active={isActive(item.href)} collapsed={collapsed} waits={waiting[item.href]} />;

    const renderSection = (section: NavSection, i: number) => (
        <div key={section.titleKey ?? i} className="flex flex-col gap-0.5">
            {section.titleKey && (
                collapsed
                    ? <div className="mx-auto my-2 h-px w-6 bg-carbon-200" aria-hidden />
                    : <div className="px-3 pb-1 pt-4 text-xs font-semibold text-carbon-500">{t(section.titleKey)}</div>
            )}
            {section.items.map(draw)}
        </div>
    );

    const secondary = props.auth.user?.isSuperAdmin ? [...SECONDARY_NAV, ADMIN_NAV_ITEM] : SECONDARY_NAV;

    return (
        <div className="flex flex-col gap-0.5 px-3 pb-3">
            {PRIMARY_NAV.map(renderSection)}
            <div className="mt-3 flex flex-col gap-0.5 border-t border-carbon-200 pt-3">{secondary.map(draw)}</div>
        </div>
    );
}
