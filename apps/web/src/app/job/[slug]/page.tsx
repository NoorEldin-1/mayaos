import { JobPage } from '@/modules/papers';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <JobPage slug={(await params).slug} />;
}
