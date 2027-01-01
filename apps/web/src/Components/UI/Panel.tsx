import { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Card shell for app pages: title row (+ optional action) over a rounded card. */
export default function Panel({
    title,
    sub,
    action,
    children,
    className,
    bodyClassName,
}: {
    title?: ReactNode;
    sub?: ReactNode;
    action?: ReactNode;
    children: ReactNode;
    className?: string;
    bodyClassName?: string;
}) {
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
