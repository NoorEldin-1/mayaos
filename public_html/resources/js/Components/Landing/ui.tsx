import { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Width-limited content block used by public pages. */
export function Container({ size = 'lg', className, children }: { size?: 'sm' | 'md' | 'lg'; className?: string; children: ReactNode }) {
    const max = size === 'sm' ? 'max-w-3xl' : size === 'md' ? 'max-w-5xl' : 'max-w-6xl';
    return <section className={cn('mx-auto w-full px-5 lg:px-8', max, className)}>{children}</section>;
}

/** White surface card used by public pages. */
export function SiteCard({ className, hover = false, children }: { className?: string; hover?: boolean; children: ReactNode }) {
    return (
        <div
            className={cn(
                'rounded-2xl border border-carbon-200 bg-card shadow-card',
                hover && 'transition-all hover:-translate-y-0.5 hover:border-carbon-300 hover:shadow-card-hover',
                className,
            )}
        >
            {children}
        </div>
    );
}

/** Small neutral tag. */
export function Tag({ className, children }: { className?: string; children: ReactNode }) {
    return (
        <span className={cn('inline-flex items-center rounded-full border border-carbon-200 bg-carbon-50 px-2.5 py-0.5 text-caption font-medium text-carbon-600', className)}>
            {children}
        </span>
    );
}

/** Long-form document card (terms, privacy, data deletion). */
export function DocCard({ children }: { children: ReactNode }) {
    return (
        <Container size="sm" className="pb-24">
            <SiteCard className="flex flex-col divide-y divide-carbon-200 px-7 sm:px-10">{children}</SiteCard>
        </Container>
    );
}

export function DocSection({ title, index, children }: { title: ReactNode; index?: number; children: ReactNode }) {
    return (
        <div className="py-7 text-start">
            <h2 className="flex items-baseline gap-3 font-display text-h4 text-carbon-900">
                {index !== undefined && (
                    <span className="font-mono text-caption font-semibold text-carbon-400" dir="ltr">
                        {String(index).padStart(2, '0')}
                    </span>
                )}
                <span>{title}</span>
            </h2>
            <div className="mt-2.5 text-body leading-relaxed text-carbon-600">{children}</div>
        </div>
    );
}
