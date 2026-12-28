import { SignedIn } from '@/lib/guards';
import Ads from '@/screens/App/Ads';

export default function Page() {
    return <SignedIn><Ads /></SignedIn>;
}
