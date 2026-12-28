import { GuestOnly } from '@/lib/guards';
import Register from '@/screens/Auth/Register';

export default function Page() {
    return <GuestOnly><Register /></GuestOnly>;
}
