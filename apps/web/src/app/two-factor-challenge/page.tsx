import { GuestOnly } from '@/lib/guards';
import TwoFactorChallenge from '@/screens/Auth/TwoFactorChallenge';

export default function Page() {
    return <GuestOnly><TwoFactorChallenge /></GuestOnly>;
}
