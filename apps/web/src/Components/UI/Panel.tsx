import { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Card shell for app pages: title row (+ optional action) over a rounded card.
 * `split` is for forms and settings: on a wide card the title and what it means stand at the
 * side and the fields take the rest, so the card fills the page without long empty rows.
 */
export default function Panel({
    title,
    sub,
    action,
    children,
    className,
    bodyClassName,
    split,
}: {
    title?: ReactNode;
    sub?: ReactNode;
    action?: ReactNode;
    children: ReactNode;
    className?: string;
    bodyClassName?: string;
    split?: boolean;
}) {
    if (split) return (
        <section className={cn('split-card rounded-2xl border border-carbon-200 bg-glass', className)}>
            <div>
                <div className="split-head p-5">
                    <div className="min-w-0">
                        {title && <h2 className="text-balance text-body font-bold text-carbon-900">{title}</h2>}
                        {sub && <p className="mt-1 text-pretty text-xs leading-relaxed text-carbon-500">{sub}</p>}
                    </div>
                    {action && <div className="shrink-0">{action}</div>}
                </div>
                <div className={cn('min-w-0', bodyClassName ?? 'p-5')}>{children}</div>
            </div>
        </section>
    );
    return (
        <section className={cn('rounded-2xl border border-carbon-200 bg-glass', className)}>
            {(title || action) && (
                <div className="flex items-center justify-between gap-3 border-b border-carbon-100 px-5 py-4">
                    <div className="min-w-0">
                        {title && <h2 className="text-body font-bold text-carbon-900">{title}</h2>}
                        {sub && <p className="mt-0.5 text-xs text-carbon-500">{sub}</p>}
                    </div>
                    {action}
                </div>
            )}
            <div className={bodyClassName ?? 'p-5'}>{children}</div>
        </section>
    );
}
