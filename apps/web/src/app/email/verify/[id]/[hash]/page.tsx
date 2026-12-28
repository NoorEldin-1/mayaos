import { SignedIn } from '@/lib/guards';
import ConfirmEmail from '@/screens/Auth/ConfirmEmail';

export default async function Page({ params }: { params: Promise<{ id: string; hash: string }> }) {
    return <SignedIn><ConfirmEmail {...await params} /></SignedIn>;
}
