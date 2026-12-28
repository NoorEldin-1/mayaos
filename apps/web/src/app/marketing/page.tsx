import { SignedIn } from '@/lib/guards';
import Marketing from '@/screens/App/Marketing';

export default function Page() {
    return <SignedIn><Marketing /></SignedIn>;
}
