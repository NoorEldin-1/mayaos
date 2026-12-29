import { RatePage } from '@/modules/papers';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <RatePage slug={(await params).slug} />;
}
