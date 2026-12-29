import { CallPage } from '@/modules/public';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <CallPage slug={(await params).slug} />;
}
