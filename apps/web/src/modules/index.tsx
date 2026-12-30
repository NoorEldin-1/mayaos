'use client';

import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';

/** Each section is loaded only when it is opened. The key is its address. */
const SECTIONS: Record<string, ComponentType> = {
    'command-center': dynamic(() => import('./command-center')),
    'operations-hub': dynamic(() => import('./operations')),
    sales: dynamic(() => import('./sales')),
    hr: dynamic(() => import('./hr')),
    finance: dynamic(() => import('./finance')),
    products: dynamic(() => import('./products')),
    warehouse: dynamic(() => import('./warehouse')),
    time: dynamic(() => import('./time')),
    'legal-advisor': dynamic(() => import('./legal')),
    support: dynamic(() => import('./support')),
    'call-center': dynamic(() => import('./calls')),
    website: dynamic(() => import('./website')),
    'smart-automations': dynamic(() => import('./automations')),
    'reputation-intelligence': dynamic(() => import('./reputation')),
    'google-scoring': dynamic(() => import('./google')),
    usage: dynamic(() => import('./usage')),
    'knowledge-base': dynamic(() => import('./knowledge')),
    'brand-voice': dynamic(() => import('./brand-voice')),
    'ai-agent': dynamic(() => import('./agent')),
};

export default function BusinessSection({ slug }: { slug: string }) {
    const Screen = SECTIONS[slug];
    return <Screen />;
}
