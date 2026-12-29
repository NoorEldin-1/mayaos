import { redirect } from 'next/navigation';

/** The address other places use for the account page. */
export default async function Page({ searchParams }: { searchParams: Promise<{ section?: string | string[] }> }) {
    const { section } = await searchParams;
    redirect(typeof section === 'string' ? `/profile?section=${encodeURIComponent(section)}` : '/profile');
}
