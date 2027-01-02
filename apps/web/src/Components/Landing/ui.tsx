import { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The content block of the public pages. All of them have one width, and it grows with the window (`max-w-site`). */
export function Container({ className, children }: { className?: string; children: ReactNode }) {
    return <section className={cn('mx-auto w-full max-w-site px-5 lg:px-8', className)}>{children}</section>;
}

/** White surface card used by public pages. */
export function SiteCard({ className, hover = false, children }: { className?: string; hover?: boolean; children: ReactNode }) {
    return (
        <div
            className={cn(
                'rounded-2xl border border-carbon-200 bg-card',
                hover && 'transition-colors hover:border-carbon-300',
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
        <Container className="pb-24">
            <SiteCard className="flex flex-col divide-y divide-carbon-200 px-7 sm:px-10">{children}</SiteCard>
        </Container>
    );
}

export function DocSection({ title, index, children }: { title: ReactNode; index?: number; children: ReactNode }) {
    return (
        <div className="grid gap-x-12 gap-y-2.5 py-7 text-start lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)]">
            <h2 className="flex items-baseline gap-3 font-display text-h4 text-carbon-900">
                {index !== undefined && (
                    <span className="font-mono text-caption font-semibold text-carbon-400" dir="ltr">
                        {String(index).padStart(2, '0')}
                    </span>
                )}
                <span>{title}</span>
            </h2>
            <div className="min-w-0 text-body leading-relaxed text-carbon-600">{children}</div>
        </div>
    );
}
