import { ContractPage } from '@/modules/papers';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    return <ContractPage slug={(await params).slug} />;
}
