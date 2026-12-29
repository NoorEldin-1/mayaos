import { SitePage } from '@/modules/public';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <SitePage slug={(await params).slug} />;
}
