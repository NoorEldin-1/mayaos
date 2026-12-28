import { SignedIn } from '@/lib/guards';
import Dashboard from '@/screens/App/Dashboard';

export default function Page() {
    return <SignedIn><Dashboard /></SignedIn>;
}
