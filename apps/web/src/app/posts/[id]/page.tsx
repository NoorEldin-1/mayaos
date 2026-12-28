import { SignedIn } from '@/lib/guards';
import Post from '@/screens/App/Post';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
    return <SignedIn><Post id={(await params).id} /></SignedIn>;
}
