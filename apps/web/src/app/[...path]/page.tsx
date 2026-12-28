import { SignedIn } from '@/lib/guards';
import ComingSoon from '@/screens/App/ComingSoon';
import Dashboard from '@/screens/App/Dashboard';
import SoonPage from '@/screens/Marketing/SoonPage';

const PUBLIC = ['customers', 'status', 'security', 'dpa'] as const;
/** Keep in sync with SOON_MODULES in Components/Layout/nav.ts. */
const MODULES = [
    'operations-hub', 'sales', 'hr', 'finance', 'products', 'time', 'legal-advisor', 'support', 'call-center',
    'website', 'smart-automations', 'reputation-intelligence', 'google-scoring', 'usage', 'ai-agent',
];

/** "Coming soon" pages; any other address opens the dashboard, as before. */
export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
    const path = (await params).path.join('/');
    const page = PUBLIC.find((p) => p === path);
    if (page) return <SoonPage page={page} />;
    return <SignedIn>{MODULES.includes(path) ? <ComingSoon module={path} /> : <Dashboard />}</SignedIn>;
}
