import { SignedIn } from '@/lib/guards';
import Profile from '@/screens/App/Profile';

export default function Page() {
    return <SignedIn><Profile /></SignedIn>;
}
