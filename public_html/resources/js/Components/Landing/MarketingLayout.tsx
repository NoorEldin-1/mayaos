import { ReactNode } from 'react';
import { Head } from '@inertiajs/react';
import { Eyebrow, GradientText } from '@components/Marketing/primitives';
import Nav    from './Nav';
import Footer from './Footer';

interface Props {
    title:        string;
    description?: string;
    children:     ReactNode;
}

/** Shared shell for every public page: fixed nav + main + footer. */
export default function MarketingLayout({ title, description, children }: Props) {
    return (
        <>
            <Head title={title}>
                {description && <meta name="description" content={description} />}
            </Head>
            <div className="flex min-h-screen flex-col bg-card font-sans text-carbon-900">
                <Nav />
                <main className="relative flex-1 overflow-x-clip">{children}</main>
                <Footer />
            </div>
        </>
    );
}

/**
 * Centred page hero for public sub-pages. `accent` (optional) is appended to
 * the title in gradient italics, as in the MayaOS design.
 */
export function MarketingHero({
    eyebrow,
    title,
    accent,
    subtitle,
    children,
}: {
    eyebrow?:  string;
    title:     string;
    accent?:   string;
    subtitle?: ReactNode;
    children?: ReactNode;
}) {
    return (
        <section className="relative overflow-hidden">
            <div
                aria-hidden
                className="pointer-events-none absolute -top-32 start-1/2 size-[560px] -translate-x-1/2 rounded-full bg-brand-gradient-tint blur-3xl rtl:translate-x-1/2"
            />
            <div className="relative mx-auto w-full max-w-3xl px-5 pb-6 pt-14 text-center sm:pt-20 lg:px-8">
                {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
                <h1 dir="auto" className="mx-auto mt-3 max-w-2xl text-balance font-display text-4xl font-bold leading-[1.08] tracking-[-1.5px] text-carbon-900 sm:text-[52px]">
                    {title}
                    {accent && <> <GradientText italic>{accent}</GradientText></>}
                </h1>
                {subtitle && (
                    <p dir="auto" className="mx-auto mt-5 max-w-2xl text-body-lg leading-relaxed text-carbon-500">{subtitle}</p>
                )}
                {children}
            </div>
        </section>
    );
}
