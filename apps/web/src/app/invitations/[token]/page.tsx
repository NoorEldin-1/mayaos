import AcceptInvitation from '@/screens/Auth/AcceptInvitation';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
    return <AcceptInvitation token={(await params).token} />;
}
