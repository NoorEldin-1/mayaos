'use client';

import { ArrowUpRight, Globe2, PartyPopper, Wallet } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, SiteCard, Tag } from '@components/Landing/ui';
import { IconTile } from '@components/Marketing/primitives';

const ROLES = [
    {
        title:    'Senior Full-Stack Engineer',
        location: 'Remote · Europe / Americas',
        type:     'Full-time',
        tags:     ['React', 'Laravel', 'TypeScript'],
    },
    {
        title:    'DevRel / Developer Advocate',
        location: 'Remote · Worldwide',
        type:     'Full-time',
        tags:     ['Open-source', 'Content', 'Community'],
    },
    {
        title:    'AI Engineer (LLM applications)',
        location: 'Remote · Worldwide',
        type:     'Full-time',
        tags:     ['LLMs', 'Prompt engineering', 'Eval'],
    },
];

const PERKS = [
    { icon: Globe2,      h: 'Fully remote',       b: 'Work from anywhere with 4 hours of overlap.' },
    { icon: Wallet,      h: 'Equity & salary',    b: 'Top-of-market cash + meaningful equity.' },
    { icon: PartyPopper, h: 'Quarterly retreats', b: 'Twice a year we get the team together IRL.' },
];

export default function Hiring() {
    return (
        <MarketingLayout title="Careers" description="Join MayaOS and help build the future of social media tooling.">
            <MarketingHero
                eyebrow="Careers"
                title="Build the future of social with us"
                subtitle="We're a small remote team building MayaOS in the open. We hire generalists who love shipping, write great code, and care about the craft."
            />

            <div dir="ltr">
                <Container size="md" className="max-w-4xl pb-14 pt-4">
                    <div className="grid gap-4 sm:grid-cols-3">
                        {PERKS.map(({ icon, h, b }) => (
                            <SiteCard key={h} className="p-5 text-start">
                                <IconTile icon={icon} accent="pulse" size="sm" />
                                <h3 className="mt-4 font-semibold text-carbon-900">{h}</h3>
                                <p className="mt-1 text-body-sm leading-relaxed text-carbon-500">{b}</p>
                            </SiteCard>
                        ))}
                    </div>
                </Container>

                <Container size="md" className="max-w-4xl pb-24">
                    <h2 className="text-start font-display text-h3 text-carbon-900">Open positions</h2>
                    <div className="mt-6 flex flex-col gap-3">
                        {ROLES.map(r => (
                            <a
                                key={r.title}
                                href="mailto:careers@kha-marketing.maya-os.com" // brand-ok
                                className="group flex flex-col gap-4 rounded-2xl border border-carbon-200 bg-card p-5 text-start shadow-card transition-all hover:border-carbon-300 hover:shadow-card-hover sm:flex-row sm:items-center sm:justify-between"
                            >
                                <div>
                                    <h3 className="flex items-center gap-1.5 font-semibold text-carbon-900 transition-colors group-hover:text-brand">
                                        {r.title}
                                        <ArrowUpRight size={15} className="opacity-0 transition-opacity group-hover:opacity-100" />
                                    </h3>
                                    <p className="mt-1 text-body-sm text-carbon-500">
                                        {r.location} · {r.type}
                                    </p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {r.tags.map(t => <Tag key={t}>{t}</Tag>)}
                                </div>
                            </a>
                        ))}
                    </div>

                    <p className="mt-10 text-center text-body-sm leading-relaxed text-carbon-500">
                        Don't see a role that fits?{' '}
                        <a
                            href="mailto:careers@kha-marketing.maya-os.com" // brand-ok
                            className="font-medium text-carbon-900 underline underline-offset-4 hover:text-brand">
                            Tell us why we should hire you →
                        </a>
                    </p>
                </Container>
            </div>
        </MarketingLayout>
    );
}
