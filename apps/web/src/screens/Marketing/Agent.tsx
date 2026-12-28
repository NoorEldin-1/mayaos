'use client';

import { ArrowRight, BookOpen, Terminal } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, SiteCard } from '@components/Landing/ui';
import { IconTile, MarketingButton } from '@components/Marketing/primitives';

const SNIPPETS = [
    {
        label: 'Install',
        code:  'npm install -g @khamarketing/cli',
    },
    {
        label: 'Authenticate',
        code:  'kha login',
    },
    {
        label: 'Schedule a post',
        code:  'kha post --text "Shipping today 🚀" --channels twitter,linkedin --at "2026-05-14 10:00"',
    },
    {
        label: 'Pipe from any agent (Claude, OpenAI)',
        code:  'echo "Write a thread about Laravel 12" | claude | kha post --channels twitter',
    },
];

const FEATURES = [
    ['Works with any agent', 'OpenClaw, Claude Code, ChatGPT, Cursor, or your own — anything that outputs text on stdout.'],
    ['Full feature parity',   'Everything you can do in the dashboard is available from the CLI: schedule, media, plugs, analytics.'],
    ['Scriptable workflows',  'Wire MayaOS into n8n, Make, Zapier, or plain bash. Cron-friendly, CI-friendly.'],
    ['Open-source',           'MIT license. Drop a PR — every contribution gets credited on the changelog.'],
];

export default function Agent() {
    return (
        <MarketingLayout
            title="AI Agents CLI"
            description="Drive MayaOS from your terminal — pipe content from any AI agent and publish to 10+ social networks."
        >
            <MarketingHero
                eyebrow="CLI"
                title="Drive MayaOS from your terminal"
                subtitle="Pipe content from OpenClaw, Claude, or any AI agent — schedule, publish, and analyze across every channel."
            />

            <div dir="ltr">
                <Container size="md" className="max-w-4xl pb-12 pt-4">
                    <div className="overflow-hidden rounded-2xl border border-[#26262b] bg-[#111113] shadow-modal">
                        <div className="flex items-center gap-3 border-b border-[#26262b] px-4 py-3">
                            <div className="flex items-center gap-1.5">
                                <span className="size-2.5 rounded-full bg-[#f87171]" />
                                <span className="size-2.5 rounded-full bg-[#fbbf24]" />
                                <span className="size-2.5 rounded-full bg-[#34d399]" />
                            </div>
                            <span className="flex items-center gap-1.5 font-mono text-caption text-[#8b8b93]">
                                <Terminal size={13} /> terminal
                            </span>
                        </div>
                        {SNIPPETS.map((s, i) => (
                            <div key={s.label} className={i > 0 ? 'border-t border-[#26262b]' : ''}>
                                <p className="px-5 pt-4 font-mono text-[11px] font-semibold uppercase tracking-[1.4px] text-[#8b8b93] sm:px-6">
                                    # {s.label}
                                </p>
                                <pre className="overflow-x-auto px-5 pb-4 pt-2 font-mono text-[13px] leading-relaxed text-[#e7e7ea] sm:px-6">
                                    <span className="select-none text-pulse-400">$ </span>{s.code}
                                </pre>
                            </div>
                        ))}
                    </div>
                </Container>

                <Container className="max-w-5xl pb-16">
                    <div className="grid gap-5 sm:grid-cols-2">
                        {FEATURES.map(([h, b]) => (
                            <SiteCard key={h} hover className="p-6">
                                <h3 className="text-body-lg font-semibold text-carbon-900">{h}</h3>
                                <p className="mt-2 text-body-sm leading-relaxed text-carbon-500">{b}</p>
                            </SiteCard>
                        ))}
                    </div>
                </Container>

                <Container size="md" className="max-w-4xl pb-24">
                    <SiteCard className="flex flex-col items-center p-8 text-center sm:p-10">
                        <IconTile icon={BookOpen} accent="mixed" />
                        <h3 className="mt-5 font-display text-h3 text-carbon-900">Get the docs</h3>
                        <p className="mx-auto mt-3 max-w-md leading-relaxed text-carbon-500">
                            Full CLI reference, configuration, and 20+ recipes for common workflows.
                        </p>
                        <MarketingButton href="/docs" variant="dark" className="mt-6" trailingIcon={<ArrowRight size={16} />}>
                            Read CLI docs
                        </MarketingButton>
                    </SiteCard>
                </Container>
            </div>
        </MarketingLayout>
    );
}
