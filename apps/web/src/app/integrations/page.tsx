import { SignedIn } from '@/lib/guards';
import Integrations from '@/screens/App/Integrations';

export default function Page() {
    return <SignedIn><Integrations /></SignedIn>;
}
