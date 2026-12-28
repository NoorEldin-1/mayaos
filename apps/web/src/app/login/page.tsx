import { GuestOnly } from '@/lib/guards';
import Login from '@/screens/Auth/Login';

export default function Page() {
    return <GuestOnly><Login /></GuestOnly>;
}
