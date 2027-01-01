import { Fragment, ReactNode } from 'react';
import { Link } from '@/lib/inertia';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { GradientText } from '@components/Marketing/primitives';
import { cn } from '@/lib/utils';

/** Something that can be an address: enough to light the first loop. The API decides. */
export const isEmail = (v: string) => /^\S+@\S+\.\S+$/.test(v);

/** Page heading for auth screens; `brand` is shown in the colour of the brand after `title`. */
export function AuthHeading({ title, brand, subtitle }: { title: ReactNode; brand?: string; subtitle?: ReactNode }) {
    return (
        <div>
            <h1 dir="auto" className="text-balance font-display text-3xl font-semibold text-carbon-900">
                {title}
                {brand && <> <GradientText italic>{brand}</GradientText></>}
            </h1>
            {subtitle && <p dir="auto" className="mt-2 text-body-sm leading-relaxed text-carbon-500">{subtitle}</p>}
        </div>
    );
}

/** "or continue with email" divider. */
export function OrDivider({ label }: { label: string }) {
    return (
        <div className="flex items-center gap-3 text-caption text-carbon-400">
            <span className="h-px flex-1 bg-carbon-200" />
            {label}
            <span className="h-px flex-1 bg-carbon-200" />
        </div>
    );
}

const ALERT = {
    success: { cls: 'border-success-border bg-success-bg text-success', Icon: CheckCircle2 },
    error:   { cls: 'border-error-border bg-error-bg text-error',       Icon: XCircle },
    warning: { cls: 'border-warning-border bg-warning-bg text-warning', Icon: AlertTriangle },
};

export function AuthAlert({ tone, children, className }: { tone: keyof typeof ALERT; children: ReactNode; className?: string }) {
    const { cls, Icon } = ALERT[tone];
    return (
        <div role={tone === 'error' ? 'alert' : 'status'} dir="auto" className={cn('flex gap-2.5 rounded-lg border px-4 py-3 text-body-sm', cls, className)}>
            <Icon size={16} className="mt-0.5 shrink-0" />
            <div className="min-w-0">{children}</div>
        </div>
    );
}

/** Text link used across auth screens. */
export function AuthLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
    return (
        <Link href={href} className={cn('font-semibold text-brand hover:underline dark:text-pulse-400', className)}>
            {children}
        </Link>
    );
}

export const authLinkButtonCls = 'font-semibold text-brand hover:underline disabled:opacity-60 dark:text-pulse-400';

/** Replace `:name` placeholders in a translated string with React nodes. */
export function fmt(template: string, values: Record<string, ReactNode>): ReactNode {
    const parts = template.split(/(:[a-z]+)/g);
    return parts.map((part, i) => {
        const key = part.startsWith(':') ? part.slice(1) : null;
        return <Fragment key={i}>{key && key in values ? values[key] : part}</Fragment>;
    });
}
