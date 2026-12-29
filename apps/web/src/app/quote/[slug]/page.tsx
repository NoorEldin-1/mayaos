import { QuotePage } from '@/modules/papers';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <QuotePage slug={(await params).slug} />;
}
