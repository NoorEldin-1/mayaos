import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { ABOUT_MAYAOS, BRAND } from '@/lib/brand';
import { GuestOnly } from '@/lib/guards';
import { originOf } from '@/lib/public-pages';
import Landing from '@/screens/Landing';

/** The picture of a shared link needs its full address, which only the running server knows. */
export async function generateMetadata(): Promise<Metadata> {
    const origin = originOf({ headers: await headers() });
    const picture = { url: `${origin}/brand/mayaos-og.png`, width: 1200, height: 630, alt: BRAND };
    return { openGraph: { type: 'website', siteName: BRAND, title: BRAND, description: ABOUT_MAYAOS, url: origin, images: [picture] }, twitter: { card: 'summary_large_image', title: BRAND, description: ABOUT_MAYAOS, images: [picture.url] } };
}

export default function Page() {
    return <GuestOnly><Landing /></GuestOnly>;
}
