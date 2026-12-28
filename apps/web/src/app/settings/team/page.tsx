import { SignedIn } from '@/lib/guards';
import Settings from '@/screens/App/Settings';

export default function Page() {
    return <SignedIn><Settings /></SignedIn>;
}
