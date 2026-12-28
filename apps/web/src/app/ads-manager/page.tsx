import { SignedIn } from '@/lib/guards';
import AdsManager from '@/screens/App/AdsManager';

export default function Page() {
    return <SignedIn><AdsManager /></SignedIn>;
}
