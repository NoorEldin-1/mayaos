import { Link } from '@/lib/inertia';
import { BRAND, BRAND_LOGO_SRC, BRAND_NAME_DARK_SRC, BRAND_NAME_LIGHT_SRC } from '@/lib/brand';
import { cn } from '@/lib/utils';

interface LogoProps {
    href?:      string | null;
    size?:      'xs' | 'sm' | 'md' | 'lg';
    className?: string;
    showName?:  boolean;
    /** White is for a surface that is dark in both themes. */
    tone?:      'default' | 'white';
}

const MARK: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
    xs: 'size-6',
    sm: 'size-7',
    md: 'size-8',
    lg: 'size-12',
};

// The full logo is 630 by 163.
const NAME: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
    xs: 'h-[22px]',
    sm: 'h-[26px]',
    md: 'h-[30px]',
    lg: 'h-11',
};

/** The drawing of the logo: with the name, or the three loops alone. */
export function Wordmark({ className, tone = 'default' }: { className?: string; tone?: 'default' | 'white' }) {
    const cls = cn('w-auto shrink-0 select-none', className);
    return (
        <>
            {tone === 'default' && <img src={BRAND_NAME_LIGHT_SRC} alt={BRAND} width={630} height={163} draggable={false} className={cn(cls, 'dark:hidden')} />}
            <img src={BRAND_NAME_DARK_SRC} alt={BRAND} width={630} height={163} draggable={false} className={cn(cls, tone === 'default' && 'hidden dark:block')} />
        </>
    );
}

export default function Logo({
    href      = '/',
    size      = 'md',
    className = '',
    showName  = true,
    tone      = 'default',
}: LogoProps) {
    const inner = (
        <span dir="ltr" className={cn('inline-flex items-center', className)}>
            {showName
                ? <Wordmark className={NAME[size]} tone={tone} />
                : <img src={BRAND_LOGO_SRC} alt={BRAND} width={48} height={48} className={cn('shrink-0 select-none', MARK[size])} draggable={false} />}
        </span>
    );

    if (!href) return inner;
    return <Link href={href} className="inline-block" aria-label={BRAND}>{inner}</Link>;
}
