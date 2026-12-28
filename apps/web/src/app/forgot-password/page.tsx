import { GuestOnly } from '@/lib/guards';
import ForgotPassword from '@/screens/Auth/ForgotPassword';

export default function Page() {
    return <GuestOnly><ForgotPassword /></GuestOnly>;
}
