import type { Metadata } from 'next';
import { SitePage } from '@/modules/public';

type Props = { params: Promise<{ slug: string }> };

/** Search engines and link previews read this without running the page. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { slug } = await params;
    const page = await fetch(`${process.env.API_BUILD_URL}/api/public/site/${encodeURIComponent(slug)}/meta`, { cache: 'no-store', signal: AbortSignal.timeout(3000) }).then((r) => (r.ok ? r.json() : null), () => null);
    if (!page) return {};
    return { title: page.title, description: page.description, openGraph: { title: page.title, description: page.description } };
}

export default async function Page({ params }: Props) {
    return <SitePage slug={(await params).slug} />;
}
