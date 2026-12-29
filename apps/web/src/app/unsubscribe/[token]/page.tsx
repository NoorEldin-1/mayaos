import type { Metadata } from 'next';
import { UnsubscribePage } from '@/modules/marketing/unsubscribe';

export const metadata: Metadata = { robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
    return <UnsubscribePage token={(await params).token} />;
}
