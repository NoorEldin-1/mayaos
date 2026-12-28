import { SignedIn } from '@/lib/guards';
import LinkedInAdsManager from '@/screens/App/LinkedInAdsManager';

export default function Page() {
    return <SignedIn><LinkedInAdsManager /></SignedIn>;
}
