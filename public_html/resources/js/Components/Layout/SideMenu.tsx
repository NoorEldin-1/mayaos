import { Link, usePage } from '@inertiajs/react';
import { ChevronsLeft } from 'lucide-react';
import { PageProps } from '@/Types';
import { useTranslation } from '@hooks/useTranslation';
import { useSidebarStore } from '@stores/useSidebarStore';
import { cn } from '@/lib/utils';
import { BRAND, BRAND_LOGO_SRC } from '@/lib/brand';
import { ADMIN_NAV_ITEM, PRIMARY_NAV, SECONDARY_NAV, SOON_NAV, type NavItem, type NavSection } from './nav';
import { SHOW_COMING_SOON } from '@/lib/features';

/** Mark + wordmark. Rendered by AppLayout above the scrolling nav so it stays put. */
export function BrandLogo({ size = 28, showName = false }: { size?: number; showName?: boolean }) {
    return (
        <span dir="ltr" className="inline-flex min-w-0 items-center gap-2.5">
            <img src={BRAND_LOGO_SRC} alt={BRAND} width={size} height={size} className="shrink-0 select-none" draggable={false} style={{ width: size, height: size }} />
            {showName && <span className="truncate font-display text-lg font-semibold text-carbon-900">{BRAND}</span>}
        </span>
    );
}

function MenuItem({ item, active, collapsed }: { item: NavItem; active: boolean; collapsed: boolean }) {
    const { t } = useTranslation();
    const label = t(item.labelKey);
    const Icon = item.icon;
    return (
        <Link
            href={item.href}
            // When the label is hidden it stays available as tooltip + accessible name.
            title={collapsed ? label : undefined}
            aria-label={collapsed ? label : undefined}
            aria-current={active ? 'page' : undefined}
            className={cn(
                'relative flex h-10 w-full items-center gap-3 rounded-md px-3 text-body-sm transition-colors',
                collapsed && 'justify-center px-0',
                active
                    ? 'bg-accent font-semibold text-carbon-900 before:absolute before:-start-3 before:bottom-2 before:top-2 before:w-[3px] before:rounded-e-full before:bg-brand-gradient-v'
                    : item.soon
                        ? 'font-normal text-carbon-400 hover:bg-carbon-50 hover:text-carbon-700'
                        : 'font-normal text-carbon-500 hover:bg-carbon-50 hover:text-carbon-900',
            )}
        >
            <span className="shrink-0"><Icon size={18} /></span>
            {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
            {!collapsed && item.soon && (
                <span className="shrink-0 rounded-full border border-carbon-200 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-carbon-400">
                    {t('shell.soon')}
                </span>
            )}
        </Link>
    );
}

/**
 * The sidebar nav list. `collapsed` = icons only (desktop toggle); the mobile
 * drawer always renders it expanded.
 */
export default function SideMenu({ collapsed: collapsedProp, showToggle = true }: { collapsed?: boolean; showToggle?: boolean }) {
    const { url, props } = usePage<PageProps>();
    const { t, isRtl } = useTranslation();
    const storeCollapsed = useSidebarStore(s => s.collapsed);
    const toggleCollapsed = useSidebarStore(s => s.toggleCollapsed);
    const collapsed = collapsedProp ?? storeCollapsed;
    const path = url.split(/[?#]/)[0];

    const isActive = (href: string) => path === href || path.startsWith(href + '/');

    const renderSection = (section: NavSection, i: number) => (
        <div key={section.titleKey ?? i} className="flex flex-col gap-0.5">
            {section.titleKey && (
                collapsed
                    ? <div className="mx-auto my-2 h-px w-6 bg-carbon-200" aria-hidden />
                    : <div className="px-3 pb-1 pt-4 font-mono text-[10.5px] font-semibold uppercase tracking-[1.4px] text-carbon-400">{t(section.titleKey)}</div>
            )}
            {section.items.map(item => (
                <MenuItem key={item.href} item={item} active={isActive(item.href)} collapsed={collapsed} />
            ))}
        </div>
    );

    const toggleLabel = t(collapsed ? 'app.expandMenu' : 'app.collapseMenu');
    const secondary = props.auth.user?.isSuperAdmin ? [...SECONDARY_NAV, ADMIN_NAV_ITEM] : SECONDARY_NAV;

    return (
        <div className="flex flex-col gap-0.5 px-3 pb-3">
            {PRIMARY_NAV.map(renderSection)}
            {SHOW_COMING_SOON && renderSection(SOON_NAV, PRIMARY_NAV.length)}

            <div className="mt-3 flex flex-col gap-0.5 border-t border-carbon-100 pt-3">
                {secondary.map(item => (
                    <MenuItem key={item.href} item={item} active={isActive(item.href)} collapsed={collapsed} />
                ))}
            </div>

            {showToggle && (
                <button
                    type="button"
                    onClick={toggleCollapsed}
                    title={collapsed ? toggleLabel : undefined}
                    aria-label={toggleLabel}
                    aria-expanded={!collapsed}
                    className={cn(
                        'mt-1 flex h-10 w-full items-center gap-3 rounded-md px-3 text-body-sm text-carbon-500 transition-colors hover:bg-carbon-50 hover:text-carbon-900',
                        collapsed && 'justify-center px-0',
                    )}
                >
                    {/* Points toward the edge it collapses to; flips when collapsed and in RTL. */}
                    <ChevronsLeft size={18} className={cn('shrink-0 transition-transform', collapsed !== isRtl && 'rotate-180')} />
                    {!collapsed && <span className="min-w-0">{toggleLabel}</span>}
                </button>
            )}
        </div>
    );
}
