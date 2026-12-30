import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SitePage } from '@/modules/public';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const about = (slug: string): Promise<{ title: string; description: string; moved?: string } | null> =>
    fetch(`${process.env.API_BUILD_URL}/api/public/site/${encodeURIComponent(slug)}/meta`, { cache: 'no-store', signal: AbortSignal.timeout(3000) }).then((r) => (r.ok ? r.json() : null), () => null);

/** Search engines and link previews read this without running the page. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { slug } = await params;
    const page = await about(slug);
    if (!page) return {};
    return { title: page.title, description: page.description, openGraph: { title: page.title, description: page.description } };
}

export default async function Page({ params, searchParams }: Props) {
    const { slug } = await params;
    const code = (await searchParams).utm_campaign;
    const moved = (await about(slug))?.moved;
    if (moved) redirect(typeof code === 'string' ? `${moved}?utm_campaign=${encodeURIComponent(code)}` : moved);
    return <SitePage slug={slug} />;
}
