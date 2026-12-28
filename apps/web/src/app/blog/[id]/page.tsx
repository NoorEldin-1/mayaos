import { notFound } from 'next/navigation';
import BlogPost from '@/screens/Marketing/BlogPost';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!/^\d+$/.test(id)) notFound();
    return <BlogPost id={Number(id)} />;
}
