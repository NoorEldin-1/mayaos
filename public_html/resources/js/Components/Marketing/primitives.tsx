/**
 * Small shared building blocks for the redesigned public marketing pages.
 * All colors trace to the accredited "MayaOS Design System" tokens
 * (blaze / pulse / carbon + brand-gradient) — no per-page palettes.
 *
 * Ported from the MayaOS design. Links use plain <a> so public pages always do
 * a full document load (they also serve as the maya-os.com landing targets).
 * Blaze/pulse tints get dark-mode variants, since this app supports dark mode.
 */
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { type LucideIcon } from 'lucide-react';

import { BRAND_LOGO_SRC } from '@/lib/brand';

export { BRAND_LOGO_SRC };

function cx(...parts: Array<string | false | null | undefined>): string {
    return parts.filter(Boolean).join(' ');
}

/* --------------------------------------------------------- gradient text */

export function GradientText({
    children,
    className,
    italic = false,
}: {
    children: ReactNode;
    className?: string;
    italic?: boolean;
}) {
    return (
        <span
            className={cx(
                'bg-brand-gradient bg-clip-text text-transparent',
                // Italic glyphs slant past their advance width; WebKit clips the
                // clipped-text background to the element box first, shaving that
                // overhang off the last letter. Pad the box out (and cancel the
                // layout shift with a matching negative margin) so it paints.
                italic && 'italic pe-[0.14em] -me-[0.14em]',
                className,
            )}
        >
            {children}
        </span>
    );
}

/* --------------------------------------------------------------- brand mark */

export function BrandMark({
    name,
    size = 'md',
}: {
    name: string;
    size?: 'sm' | 'md';
}) {
    const mark = size === 'sm' ? 'size-7' : 'size-8';
    const text = size === 'sm' ? 'text-lg' : 'text-xl';
    return (
        <span className="flex items-center gap-2.5">
            <img
                src={BRAND_LOGO_SRC}
                alt=""
                aria-hidden
                className={cx('shrink-0', mark)}
                width={32}
                height={32}
            />
            <span className={cx('font-display font-bold tracking-[-0.4px] text-carbon-900', text)}>
                {name}
            </span>
        </span>
    );
}

/* ------------------------------------------------------------------ button */

type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'dark';
type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANT: Record<ButtonVariant, string> = {
    primary:
        'bg-brand-gradient text-white shadow-card hover:shadow-cta hover:brightness-[1.03]',
    outline:
        'border border-carbon-200 bg-card text-carbon-900 hover:border-carbon-300 hover:bg-carbon-50',
    ghost: 'text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900',
    dark: 'bg-carbon-900 text-carbon-0 hover:bg-carbon-800',
};

const SIZE: Record<ButtonSize, string> = {
    sm: 'h-9 px-4 text-body-sm',
    md: 'h-11 px-5 text-body',
    lg: 'h-12 px-6 text-body-lg',
};

interface MarketingButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    icon?: ReactNode;
    trailingIcon?: ReactNode;
    full?: boolean;
}

export function MarketingButton({
    variant = 'primary',
    size = 'md',
    icon,
    trailingIcon,
    full = false,
    className,
    children,
    ...rest
}: MarketingButtonProps) {
    return (
        <a
            className={cx(
                'inline-flex select-none items-center justify-center gap-2 rounded-full font-semibold',
                'transition-[transform,box-shadow,background-color,border-color,color,filter] duration-150',
                'active:translate-y-px',
                VARIANT[variant],
                SIZE[size],
                full && 'w-full',
                className,
            )}
            {...rest}
        >
            {icon}
            {children}
            {trailingIcon}
        </a>
    );
}

/* -------------------------------------------------------------- eyebrow */

export function Eyebrow({
    children,
    className,
}: {
    children: ReactNode;
    className?: string;
}) {
    return (
        <p
            className={cx(
                'font-mono text-caption font-semibold uppercase tracking-[1.6px] text-pulse-600 dark:text-pulse-400',
                className,
            )}
        >
            {children}
        </p>
    );
}

/* ------------------------------------------------------- section heading */

export function SectionHeading({
    eyebrow,
    title,
    subtitle,
    align = 'center',
    className,
}: {
    eyebrow?: string;
    title: ReactNode;
    subtitle?: ReactNode;
    align?: 'center' | 'start';
    className?: string;
}) {
    return (
        <div
            className={cx(
                align === 'center' ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl text-start',
                className,
            )}
        >
            {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
            <h2 className="mt-3 font-display text-3xl font-bold leading-[1.12] tracking-[-1px] text-carbon-900 sm:text-[40px]">
                {title}
            </h2>
            {subtitle && (
                <p className="mt-4 text-body-lg leading-relaxed text-carbon-500">{subtitle}</p>
            )}
        </div>
    );
}

/* ---------------------------------------------------- section wrapper */

export function Section({
    children,
    className,
    id,
    muted = false,
}: {
    children: ReactNode;
    className?: string;
    id?: string;
    /** carbon-50 band with hairline top/bottom borders. */
    muted?: boolean;
}) {
    return (
        <section
            id={id}
            className={cx(
                'py-20 sm:py-24',
                muted && 'border-y border-carbon-200 bg-carbon-50',
                className,
            )}
        >
            <div className="mx-auto w-full max-w-6xl px-5 lg:px-8">{children}</div>
        </section>
    );
}

/* --------------------------------------------------------------------- hero */

/** Centered page hero: eyebrow + lead line with a gradient-italic word + an
 *  optional trailing suffix + subtitle. Used by every public sub-page. */
export function Hero({
    eyebrow,
    title,
    italic,
    suffix,
    subtitle,
    children,
}: {
    eyebrow?: string;
    title: string;
    italic: string;
    suffix?: string;
    subtitle?: ReactNode;
    children?: ReactNode;
}) {
    return (
        <section className="relative overflow-hidden">
            <div
                aria-hidden
                className="pointer-events-none absolute -top-32 start-1/2 size-[560px] -translate-x-1/2 rounded-full bg-brand-gradient-tint blur-3xl"
            />
            <div className="relative mx-auto w-full max-w-3xl px-5 pb-4 pt-16 text-center sm:pt-24 lg:px-8">
                {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
                <h1 className="mx-auto mt-3 max-w-2xl font-display text-4xl font-bold leading-[1.06] tracking-[-1.5px] text-carbon-900 sm:text-6xl">
                    {title} <GradientText italic>{italic}</GradientText>
                    {suffix ? ` ${suffix}` : ''}
                </h1>
                {subtitle && (
                    <p className="mx-auto mt-5 max-w-2xl text-body-lg leading-relaxed text-carbon-500">
                        {subtitle}
                    </p>
                )}
                {children}
            </div>
        </section>
    );
}

/* -------------------------------------------------------------------- badge */

export type BadgeTone =
    | 'neutral'
    | 'success'
    | 'warning'
    | 'error'
    | 'info'
    | 'blaze'
    | 'pulse';

const BADGE_TONE: Record<BadgeTone, string> = {
    neutral: 'border-carbon-200 bg-carbon-50 text-carbon-600',
    success: 'border-success-border bg-success-bg text-success',
    warning: 'border-warning-border bg-warning-bg text-warning',
    error: 'border-error-border bg-error-bg text-error',
    info: 'border-info-border bg-info-bg text-info',
    blaze: 'border-blaze-200 bg-blaze-50 text-blaze-600 dark:border-blaze-500/30 dark:bg-blaze-500/15 dark:text-blaze-400',
    pulse: 'border-pulse-200 bg-pulse-50 text-pulse-600 dark:border-pulse-500/30 dark:bg-pulse-500/15 dark:text-pulse-400',
};

export function Badge({
    tone = 'neutral',
    dot = false,
    mono = false,
    className,
    children,
}: {
    tone?: BadgeTone;
    dot?: boolean;
    mono?: boolean;
    className?: string;
    children: ReactNode;
}) {
    return (
        <span
            className={cx(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption font-semibold',
                mono && 'font-mono',
                BADGE_TONE[tone],
                className,
            )}
        >
            {dot && <span className="size-1.5 rounded-full bg-current" />}
            {children}
        </span>
    );
}

/* --------------------------------------------------------------------- card */

/** White surface card — the light-mode replacement for the legacy glass-card. */
export function Card({
    hover = false,
    className,
    children,
}: {
    hover?: boolean;
    className?: string;
    children: ReactNode;
}) {
    return (
        <div
            className={cx(
                'rounded-2xl border border-carbon-200 bg-card shadow-card',
                hover &&
                    'transition-all hover:-translate-y-0.5 hover:border-carbon-300 hover:shadow-card-hover',
                className,
            )}
        >
            {children}
        </div>
    );
}

/* ---------------------------------------------------------------- icon tile */

export type TileAccent =
    | 'blaze'
    | 'pulse'
    | 'mixed'
    | 'success'
    | 'info'
    | 'warning'
    | 'error';

const TILE: Record<TileAccent, string> = {
    blaze: 'bg-blaze-50 text-blaze-600 dark:bg-blaze-500/15 dark:text-blaze-400',
    pulse: 'bg-pulse-50 text-pulse-600 dark:bg-pulse-500/15 dark:text-pulse-400',
    mixed: 'bg-brand-gradient text-white',
    success: 'bg-success-bg text-success',
    info: 'bg-info-bg text-info',
    warning: 'bg-warning-bg text-warning',
    error: 'bg-error-bg text-error',
};

/** Accent icon chip. Pass a lucide icon component as `icon`. */
export function IconTile({
    icon: Icon,
    accent = 'blaze',
    size = 'md',
    className,
}: {
    icon: LucideIcon;
    accent?: TileAccent;
    size?: 'sm' | 'md' | 'lg';
    className?: string;
}) {
    const box =
        size === 'sm' ? 'size-9 rounded-lg' : size === 'lg' ? 'size-14 rounded-2xl' : 'size-11 rounded-xl';
    const glyph = size === 'sm' ? 16 : size === 'lg' ? 24 : 20;
    return (
        <span
            className={cx(
                'grid shrink-0 place-items-center shadow-sidebar-card',
                box,
                TILE[accent],
                className,
            )}
        >
            <Icon size={glyph} strokeWidth={1.9} />
        </span>
    );
}

/* ---------------------------------------------------------------- stat band */

/** Muted counter band — big gradient numbers over labels. */
export function StatBand({ stats }: { stats: { value: string; label: string }[] }) {
    return (
        <Section muted>
            <div className="grid grid-cols-2 gap-8 text-center lg:grid-cols-4">
                {stats.map((s) => (
                    <div key={s.label}>
                        <p className="font-display text-5xl font-bold leading-none tabular-nums sm:text-6xl">
                            <GradientText>{s.value}</GradientText>
                        </p>
                        <p className="mt-3 text-body-sm text-carbon-500">{s.label}</p>
                    </div>
                ))}
            </div>
        </Section>
    );
}
