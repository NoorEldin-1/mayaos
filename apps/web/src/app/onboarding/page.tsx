import { SignedIn } from '@/lib/guards';
import Wizard from '@/modules/onboarding/wizard';

export default function Page() {
    return <SignedIn><Wizard /></SignedIn>;
}
