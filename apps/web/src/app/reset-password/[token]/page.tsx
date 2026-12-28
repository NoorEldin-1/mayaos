import { GuestOnly } from '@/lib/guards';
import ResetPassword from '@/screens/Auth/ResetPassword';

interface Props {
    params: Promise<{ token: string }>;
    searchParams: Promise<{ email?: string | string[] }>;
}

export default async function Page({ params, searchParams }: Props) {
    const { email } = await searchParams;
    return <GuestOnly><ResetPassword token={(await params).token} email={typeof email === 'string' ? email : ''} /></GuestOnly>;
}
