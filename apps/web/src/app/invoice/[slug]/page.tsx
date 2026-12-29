import { InvoicePage } from '@/modules/papers';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <InvoicePage slug={(await params).slug} />;
}
