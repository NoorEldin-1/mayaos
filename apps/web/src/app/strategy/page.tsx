import { SignedIn } from '@/lib/guards';
import Strategy from '@/screens/App/Strategy';

export default function Page() {
    return <SignedIn><Strategy /></SignedIn>;
}
