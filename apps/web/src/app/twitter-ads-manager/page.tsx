import { SignedIn } from '@/lib/guards';
import TwitterAdsManager from '@/screens/App/TwitterAdsManager';

export default function Page() {
    return <SignedIn><TwitterAdsManager /></SignedIn>;
}
