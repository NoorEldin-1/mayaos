import { SignedIn } from '@/lib/guards';
import Billing from '@/screens/App/Billing';

export default function Page() {
    return <SignedIn><Billing /></SignedIn>;
}
