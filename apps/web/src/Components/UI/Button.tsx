import { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: 'primary' | 'brand' | 'secondary' | 'danger' | 'ghost';
    size?: 'sm' | 'md' | 'lg';
    loading?: boolean;
    children: ReactNode;
}

// Design system: the main in-app action is the dark carbon button; `brand` is the
// orange→magenta gradient used for headline CTAs.
const variants = {
    primary:   'bg-carbon-900 text-carbon-0 hover:bg-carbon-800',
    brand:     'bg-brand-gradient text-white shadow-card hover:shadow-cta hover:brightness-[1.03]',
    secondary: 'border border-carbon-200 bg-card text-carbon-900 hover:border-carbon-300 hover:bg-carbon-50',
    danger:    'bg-error text-white hover:opacity-90',
    ghost:     'text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900',
};

const sizes = {
    sm: 'h-8 px-3 text-xs',
    md: 'h-10 px-4 text-sm',
    lg: 'h-11 px-6 text-body',
};

export default function Button({
    variant = 'primary',
    size = 'md',
    loading = false,
    disabled,
    className,
    children,
    ...props
}: Props) {
    return (
        <button
            {...props}
            disabled={disabled || loading}
            className={cn(
                'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                'disabled:cursor-not-allowed disabled:opacity-50',
                variants[variant],
                sizes[size],
                className,
            )}
        >
            {loading && <Loader2 className="size-4 animate-spin" />}
            {children}
        </button>
    );
}
