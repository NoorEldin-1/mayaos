import { SignedIn } from '@/lib/guards';
import Calendar from '@/screens/App/Calendar';

export default function Page() {
    return <SignedIn><Calendar /></SignedIn>;
}
