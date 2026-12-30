import type { ComponentType } from 'react';
import { SignedIn } from '@/lib/guards';
import BusinessSection from '@/modules';
import Dashboard from '@/screens/App/Dashboard';
import Customers from '@/screens/Marketing/Customers';
import Dpa from '@/screens/Marketing/Dpa';
import Security from '@/screens/Marketing/Security';
import Status from '@/screens/Marketing/Status';

const PUBLIC: Record<string, ComponentType> = { customers: Customers, status: Status, security: Security, dpa: Dpa };
/** Keep in sync with SECTIONS in src/modules/index.tsx. */
const SECTIONS = [
    'command-center', 'operations-hub', 'sales', 'hr', 'finance', 'products', 'warehouse', 'time', 'legal-advisor', 'support', 'call-center',
    'website', 'smart-automations', 'reputation-intelligence', 'google-scoring', 'usage', 'ai-agent', 'knowledge-base', 'brand-voice',
];

/** The business sections and four public pages; any other address opens the dashboard, as before. */
export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
    const path = (await params).path.join('/');
    const Public = Object.hasOwn(PUBLIC, path) ? PUBLIC[path] : null;
    if (Public) return <Public />;
    return <SignedIn>{SECTIONS.includes(path) ? <BusinessSection key={path} slug={path} /> : <Dashboard />}</SignedIn>;
}
