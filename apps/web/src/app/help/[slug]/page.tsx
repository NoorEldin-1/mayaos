import { HelpPage } from '@/modules/public';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <HelpPage slug={(await params).slug} />;
}
