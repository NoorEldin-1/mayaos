import { Link } from '@inertiajs/react';
import { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

type Variant = 'primary' | 'gradient' | 'outline' | 'ghost' | 'white' | 'dark';
type Size    = 'sm' | 'md' | 'lg';

interface BaseProps {
    variant?: Variant;
    size?: Size;
    rounded?: 'lg' | 'full' | 'md';
    loading?: boolean;
    icon?: ReactNode;
    iconRight?: ReactNode;
    children: ReactNode;
    className?: string;
}

// MayaOS buttons: the brand gradient pill is the main call to action.
const GRADIENT = 'bg-brand-gradient text-white shadow-card hover:shadow-cta hover:brightness-[1.03]';

const VARIANTS: Record<Variant, string> = {
    primary:  GRADIENT,
    gradient: GRADIENT,
    white:    GRADIENT,
    outline:  'border border-carbon-200 bg-card text-carbon-900 hover:border-carbon-300 hover:bg-carbon-50',
    ghost:    'text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900',
    dark:     'bg-carbon-900 text-carbon-0 hover:bg-carbon-800',
};

const SIZES: Record<Size, string> = {
    sm: 'h-9 px-4 text-body-sm',
    md: 'h-11 px-5 text-body',
    lg: 'h-12 px-6 text-body-lg',
};

const ROUNDED: Record<'lg' | 'full' | 'md', string> = {
    lg:   'rounded-full',
    full: 'rounded-full',
    md:   'rounded-lg',
};

const buildClass = (variant: Variant, size: Size, rounded: 'lg' | 'full' | 'md', extra?: string) =>
    cn(
        'inline-flex select-none items-center justify-center gap-2 font-semibold',
        'transition-[transform,box-shadow,background-color,border-color,color,filter] duration-150 active:translate-y-px',
        VARIANTS[variant],
        SIZES[size],
        ROUNDED[rounded],
        'disabled:cursor-not-allowed disabled:opacity-60',
        extra,
    );

interface ButtonProps extends BaseProps, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'> {
    href?: never;
}
interface LinkProps extends BaseProps {
    href: string;
}

export default function PrimaryButton(props: ButtonProps | LinkProps) {
    const {
        variant  = 'primary',
        size     = 'md',
        rounded  = 'lg',
        loading,
        icon,
        iconRight,
        children,
        className,
        ...rest
    } = props as BaseProps & Record<string, unknown>;

    const cls = buildClass(variant, size, rounded, className);

    const inner = (
        <>
            {loading ? <Loader2 size={16} className="animate-spin" /> : icon}
            <span>{children}</span>
            {iconRight}
        </>
    );

    if ('href' in props && props.href) {
        return <Link href={props.href} className={cls}>{inner}</Link>;
    }

    return (
        <button
            {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}
            className={cls}
            disabled={loading || (rest as ButtonHTMLAttributes<HTMLButtonElement>).disabled}
        >
            {inner}
        </button>
    );
}
