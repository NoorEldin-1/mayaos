'use client';

import { Check } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container } from '@components/Landing/ui';
import { SUPPORT_EMAIL } from '@/lib/brand';

interface Row {
    label:  string;
    kha: string | boolean;
    buffer: string | boolean;
    hoot:   string | boolean;
    later:  string | boolean;
}

const ROWS: Row[] = [
    { label: 'Open-source',              kha: true,         buffer: false,       hoot: false,        later: false },
    { label: 'Self-host option',         kha: true,         buffer: false,       hoot: false,        later: false },
    { label: 'Free tier',                kha: 'Generous',   buffer: 'Limited',   hoot: false,        later: 'Limited' },
    { label: 'AI content generation',    kha: 'GPT-4 + DALL-E', buffer: 'Basic', hoot: 'Add-on $',   later: 'Basic' },
    { label: 'Number of channels',       kha: '10+ native', buffer: '6',         hoot: '35',         later: '8' },
    { label: 'Public REST API',          kha: true,         buffer: 'Paid only', hoot: 'Paid only',  later: false },
    { label: 'Webhooks',                 kha: true,         buffer: 'Limited',   hoot: true,         later: false },
    { label: 'RSS autopost',             kha: true,         buffer: 'Add-on',    hoot: true,         later: false },
    { label: 'Approval workflows',       kha: true,         buffer: 'Paid only', hoot: 'Paid only',  later: 'Paid only' },
    { label: 'Per-month cost (Pro)',     kha: '$29',        buffer: '$30',       hoot: '$99',        later: '$25' },
];

function Cell({ v }: { v: string | boolean }) {
    if (v === true) return (
        <span className="mx-auto grid size-6 place-items-center rounded-full bg-success-bg text-success">
            <Check size={14} strokeWidth={3} />
        </span>
    );
    if (v === false) return <span className="text-carbon-300">—</span>;
    return <span className="text-body-sm text-carbon-700">{v}</span>;
}

export default function Compare() {
    return (
        <MarketingLayout
            title="Compare"
            description="MayaOS vs Buffer, Hootsuite, Later — feature-by-feature comparison."
        >
            <MarketingHero
                eyebrow="Compare"
                title="MayaOS vs everyone else"
                subtitle="An honest side-by-side. We win on open-source, AI, and price — most everywhere else it's a wash."
            />

            <div dir="ltr">
                <Container className="max-w-5xl pb-24 pt-4">
                    <div className="overflow-x-auto rounded-2xl border border-carbon-200 bg-card shadow-card">
                        <table className="w-full min-w-[640px] text-body-sm">
                            <thead>
                                <tr className="border-b border-carbon-200 bg-carbon-50">
                                    <th className="w-1/3 p-4 text-start font-mono text-caption font-semibold uppercase tracking-[1.2px] text-carbon-400">Feature</th>
                                    <th className="p-4 text-center font-display text-body font-bold text-carbon-900">
                                        <span className="bg-brand-gradient bg-clip-text text-transparent">MayaOS</span>
                                    </th>
                                    <th className="p-4 text-center font-medium text-carbon-500">Buffer</th>
                                    <th className="p-4 text-center font-medium text-carbon-500">Hootsuite</th>
                                    <th className="p-4 text-center font-medium text-carbon-500">Later</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-carbon-200">
                                {ROWS.map(r => (
                                    <tr key={r.label} className="transition-colors hover:bg-carbon-50/60">
                                        <td className="p-4 font-medium text-carbon-900">{r.label}</td>
                                        <td className="bg-pulse-500/[0.05] p-4 text-center"><Cell v={r.kha} /></td>
                                        <td className="p-4 text-center"><Cell v={r.buffer} /></td>
                                        <td className="p-4 text-center"><Cell v={r.hoot} /></td>
                                        <td className="p-4 text-center"><Cell v={r.later} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <p className="mt-6 text-center text-caption text-carbon-500">
                        Comparison data sourced from public pricing pages on May 1, 2026. Send corrections to{' '}
                        <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-2 hover:text-carbon-900">{SUPPORT_EMAIL}</a>.
                    </p>
                </Container>
            </div>
        </MarketingLayout>
    );
}
