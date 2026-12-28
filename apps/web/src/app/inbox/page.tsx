import { SignedIn } from '@/lib/guards';
import Inbox from '@/screens/App/Inbox';

export default function Page() {
    return <SignedIn><Inbox /></SignedIn>;
}
