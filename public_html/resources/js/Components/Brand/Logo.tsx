import { Link } from '@inertiajs/react';
import { BRAND, BRAND_LOGO_SRC } from '@/lib/brand';
import { cn } from '@/lib/utils';

interface LogoProps {
    href?:      string | null;
    size?:      'xs' | 'sm' | 'md' | 'lg';
    className?: string;
    showName?:  boolean;
    /** Text colour for the name; white is used on the brand-gradient panel. */
    tone?:      'default' | 'white';
}

const MARK: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
    xs: 'size-6',
    sm: 'size-7',
    md: 'size-8',
    lg: 'size-12',
};

const NAME: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
    xs: 'text-base',
    sm: 'text-lg',
    md: 'text-xl',
    lg: 'text-3xl',
};

/** MayaOS mark + name. */
export default function Logo({
    href      = '/',
    size      = 'md',
    className = '',
    showName  = true,
    tone      = 'default',
}: LogoProps) {
    const inner = (
        <span dir="ltr" className={cn('inline-flex items-center gap-2.5', className)}>
            <img
                src={BRAND_LOGO_SRC}
                alt={showName ? '' : BRAND}
                aria-hidden={showName || undefined}
                width={48}
                height={48}
                className={cn('shrink-0 select-none', MARK[size])}
                draggable={false}
            />
            {showName && (
                <span
                    className={cn(
                        'select-none font-display font-bold tracking-[-0.4px]',
                        NAME[size],
                        tone === 'white' ? 'text-white' : 'text-carbon-900',
                    )}
                >
                    {BRAND}
                </span>
            )}
        </span>
    );

    if (!href) return inner;
    return <Link href={href} className="inline-block" aria-label={BRAND}>{inner}</Link>;
}
