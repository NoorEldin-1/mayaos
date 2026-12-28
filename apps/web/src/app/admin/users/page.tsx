import { SignedIn } from '@/lib/guards';
import Admin from '@/screens/App/Admin';

export default function Page() {
    return <SignedIn admin><Admin /></SignedIn>;
}
