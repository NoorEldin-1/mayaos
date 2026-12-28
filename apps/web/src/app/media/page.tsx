import { SignedIn } from '@/lib/guards';
import Media from '@/screens/App/Media';

export default function Page() {
    return <SignedIn><Media /></SignedIn>;
}
