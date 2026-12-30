import { ReactNode } from 'react';
import { Link } from '@/lib/inertia';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type KpiAccent = 'blaze' | 'pulse' | 'success' | 'info' | 'warning' | 'error' | 'neutral';

const ACCENT: Record<KpiAccent, string> = {
    blaze:   'bg-blaze-50 text-blaze-600 dark:bg-blaze-500/15 dark:text-blaze-400',
    pulse:   'bg-pulse-50 text-pulse-600 dark:bg-pulse-500/15 dark:text-pulse-400',
    success: 'bg-success-bg text-success',
    info:    'bg-info-bg text-info',
    warning: 'bg-warning-bg text-warning',
    error:   'bg-error-bg text-error',
    neutral: 'bg-carbon-100 text-carbon-600',
};

/** KPI tile: label + icon chip, big number, hint. Renders as a link when `href` is set. */
export default function KpiCard({
    label,
    value,
    hint,
    icon: Icon,
    accent = 'blaze',
    href,
    className,
}: {
    label: ReactNode;
    value: ReactNode;
    hint?: ReactNode;
    icon?: LucideIcon;
    accent?: KpiAccent;
    href?: string;
    className?: string;
}) {
    const body = (
        <>
            <div className="mb-3 flex items-start justify-between gap-2">
                <span className="text-xs font-medium text-carbon-500">{label}</span>
                {Icon && (
                    <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-lg', ACCENT[accent])}>
                        <Icon size={15} />
                    </span>
                )}
            </div>
            {/* An amount with its currency stays on one line in two columns of a phone. */}
            <div className={cn('font-display font-bold leading-none tabular-nums text-carbon-900', typeof value === 'string' && value.length > 7 ? 'text-lg min-[400px]:text-2xl sm:text-3xl' : 'text-3xl')}>
                {value ?? <span className="inline-block h-7 w-12 animate-pulse rounded-md bg-carbon-100" />}
            </div>
            {hint && <div className="mt-1.5 text-xs text-carbon-500">{hint}</div>}
        </>
    );

    const cls = cn('block rounded-2xl border border-carbon-200 bg-card p-5', className);
    if (href) {
        return (
            <Link href={href} className={cn(cls, 'transition-all hover:-translate-y-0.5 hover:border-carbon-300 hover:shadow-card-hover')}>
                {body}
            </Link>
        );
    }
    return <div className={cls}>{body}</div>;
}
