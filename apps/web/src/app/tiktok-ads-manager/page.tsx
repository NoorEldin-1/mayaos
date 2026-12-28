import { SignedIn } from '@/lib/guards';
import TikTokAdsManager from '@/screens/App/TikTokAdsManager';

export default function Page() {
    return <SignedIn><TikTokAdsManager /></SignedIn>;
}
