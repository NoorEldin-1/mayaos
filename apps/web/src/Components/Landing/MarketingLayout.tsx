import { ReactNode } from 'react';
import { Head } from '@/lib/inertia';
import Loops from '@components/Brand/Loops';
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
            <div className="site flex min-h-screen flex-col bg-carbon-50 font-sans text-carbon-900">
                <Nav />
                <main className="relative flex-1 overflow-x-clip">{children}</main>
                <Footer />
            </div>
        </>
    );
}

/** The top of a public page: what it is about, with the three loops behind its far edge. `accent` ends the title in the colour of the brand. */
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
            <div aria-hidden className="pointer-events-none absolute inset-0 hidden overflow-hidden [mask-image:linear-gradient(#000_45%,transparent_96%)] md:block"><span className="absolute -end-24 -top-16 opacity-60"><Loops size={420} thin spin /></span></div>
            <div className="relative mx-auto w-full max-w-site px-5 pb-8 pt-14 text-start sm:pt-20 lg:px-8">
                {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
                <h1 dir="auto" className="mt-3 max-w-2xl text-balance font-display text-4xl font-semibold leading-[1.1] tracking-[-1px] text-carbon-900 rtl:leading-[1.3] rtl:tracking-normal sm:text-[3.25rem]">
                    {title}
                    {accent && <> <GradientText italic>{accent}</GradientText></>}
                </h1>
                {subtitle && (
                    <p dir="auto" className="mt-5 max-w-xl text-pretty text-body-lg leading-relaxed text-carbon-600">{subtitle}</p>
                )}
                {children}
            </div>
        </section>
    );
}
