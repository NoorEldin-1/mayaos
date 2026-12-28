import type { Metadata } from 'next';
import Terms from '@/screens/Marketing/Terms';

export const metadata: Metadata = { title: 'MayaOS Terms of Service' };

export default function Page() {
    return <Terms />;
}
