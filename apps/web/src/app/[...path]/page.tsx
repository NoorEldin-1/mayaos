import { SignedIn } from '@/lib/guards';
import BusinessSection from '@/modules';
import Dashboard from '@/screens/App/Dashboard';
import SoonPage from '@/screens/Marketing/SoonPage';

const PUBLIC = ['customers', 'status', 'security', 'dpa'] as const;
/** Keep in sync with SECTIONS in src/modules/index.tsx. */
const SECTIONS = [
    'operations-hub', 'sales', 'hr', 'finance', 'products', 'time', 'legal-advisor', 'support', 'call-center',
    'website', 'smart-automations', 'reputation-intelligence', 'google-scoring', 'usage', 'ai-agent',
];

/** The business sections and the public "Coming soon" pages; any other address opens the dashboard, as before. */
export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
    const path = (await params).path.join('/');
    const page = PUBLIC.find((p) => p === path);
    if (page) return <SoonPage page={page} />;
    return <SignedIn>{SECTIONS.includes(path) ? <BusinessSection key={path} slug={path} /> : <Dashboard />}</SignedIn>;
}
