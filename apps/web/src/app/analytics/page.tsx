import { SignedIn } from '@/lib/guards';
import Analytics from '@/screens/App/Analytics';

export default function Page() {
    return <SignedIn><Analytics /></SignedIn>;
}
