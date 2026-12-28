import { SignedIn } from '@/lib/guards';
import GoogleAdsManager from '@/screens/App/GoogleAdsManager';

export default function Page() {
    return <SignedIn><GoogleAdsManager /></SignedIn>;
}
