import { notFound } from 'next/navigation';
import { GUIDES } from '@/lib/guides';
import DocsGuide from '@/screens/Marketing/DocsGuide';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    const guide = GUIDES.find((g) => g.slug === slug);
    if (!guide) notFound();
    return <DocsGuide key={slug} guide={guide} />;
}
