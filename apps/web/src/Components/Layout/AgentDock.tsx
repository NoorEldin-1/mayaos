'use client';

import { usePathname } from 'next/navigation';
import { lazy, Suspense } from 'react';
import { usePage } from '@/lib/inertia';
import { useAgent } from '@stores/useAgent';

// Loaded on the first press: the public pages have no use for it.
const AgentPanel = lazy(() => import('@/modules/agent-panel'));

/** Outside the pages, so the panel and its conversation stay while somebody moves through the app. The button is in TopMenu. */
export default function AgentDock() {
    const { auth, agent } = usePage().props;
    const open = useAgent((s) => s.open);
    const path = usePathname();
    if (!open || !auth.user || !agent || path === '/ai-agent' || path.startsWith('/admin')) return null;
    return <Suspense><AgentPanel /></Suspense>;
}
