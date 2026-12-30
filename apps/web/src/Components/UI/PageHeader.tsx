import { createContext, ReactNode, useContext } from 'react';
import { cn } from '@/lib/utils';

/** Inside a page that has its own title, the title of a panel comes under it. */
export const InsidePage = createContext(false);

/** MayaOS page header: mono eyebrow, display title, optional subtitle and actions. */
export default function PageHeader({
    eyebrow,
    title,
    subtitle,
    actions,
    className,
}: {
    eyebrow?: ReactNode;
    title: ReactNode;
    subtitle?: ReactNode;
    actions?: ReactNode;
    className?: string;
}) {
    const Title = useContext(InsidePage) ? 'h2' : 'h1';
    return (
        <div className={cn('mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between', className)}>
            <div className="min-w-0">
                {eyebrow && (
                    <div className="mb-1.5 font-mono text-xs uppercase tracking-[1.5px] text-carbon-500">{eyebrow}</div>
                )}
                <Title dir="auto" className="font-display text-2xl font-bold tracking-[-0.6px] text-carbon-900 sm:text-3xl">
                    {title}
                </Title>
                {subtitle && <p dir="auto" className="mt-1.5 max-w-2xl text-body-sm text-carbon-500">{subtitle}</p>}
            </div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>}
        </div>
    );
}
