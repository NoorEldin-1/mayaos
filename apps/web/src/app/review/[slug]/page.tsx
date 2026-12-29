import { ReviewPage } from '@/modules/papers';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <ReviewPage slug={(await params).slug} />;
}
