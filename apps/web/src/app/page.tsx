import { GuestOnly } from '@/lib/guards';
import Landing from '@/screens/Landing';

export default function Page() {
    return <GuestOnly><Landing /></GuestOnly>;
}
