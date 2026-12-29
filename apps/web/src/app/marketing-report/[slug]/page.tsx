import type { Metadata } from 'next';
import { SharedReport } from '@/modules/marketing/reports';

export const metadata: Metadata = { robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <SharedReport slug={(await params).slug} />;
}
