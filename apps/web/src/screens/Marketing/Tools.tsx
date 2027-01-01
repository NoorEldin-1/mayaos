'use client';

import { ArrowUpRight } from 'lucide-react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container } from '@components/Landing/ui';

interface Tool {
    title:    string;
    blurb:    string;
    href:     string;
    external?: boolean;
}

const TOOLS: Tool[] = [
    { title: 'Hashtag Generator',     blurb: 'Generate 30 hashtags tuned to your platform and audience using GPT-4.',         href: 'https://kha-marketing.maya-os.com/docs/tools/hashtags',   external: true }, // brand-ok: no page of its own yet
    { title: 'Twitter Bio Generator', blurb: 'Generate a Twitter / X bio in 3 styles: professional, witty, technical.',     href: 'https://kha-marketing.maya-os.com/docs/tools/bio',         external: true }, // brand-ok: no page of its own yet
    { title: 'Post Idea Generator',   blurb: 'Stuck for content? Get 10 post ideas tailored to your niche in seconds.',     href: 'https://kha-marketing.maya-os.com/docs/tools/ideas',       external: true }, // brand-ok: no page of its own yet
    { title: 'Image Resizer',         blurb: 'Resize any image to the perfect dimensions for every social platform.',       href: 'https://kha-marketing.maya-os.com/docs/tools/resize',      external: true }, // brand-ok: no page of its own yet
    { title: 'Best Time to Post',     blurb: 'See the optimal posting time for each platform, based on aggregated data.',   href: 'https://kha-marketing.maya-os.com/docs/tools/timing',      external: true }, // brand-ok: no page of its own yet
    { title: 'UTM Builder',           blurb: 'Build trackable UTM URLs for every post in one click.',                       href: 'https://kha-marketing.maya-os.com/docs/tools/utm',         external: true }, // brand-ok: no page of its own yet
    { title: 'Emoji Picker',          blurb: 'Find emojis by keyword, grouped by social-media-friendly categories.',        href: 'https://kha-marketing.maya-os.com/docs/tools/emoji',       external: true }, // brand-ok: no page of its own yet
    { title: 'Caption Rewriter',      blurb: 'Rewrite any caption in 5 tones: professional, casual, witty, urgent, calm.',  href: 'https://kha-marketing.maya-os.com/docs/tools/rewrite',     external: true }, // brand-ok: no page of its own yet
];

export default function Tools() {
    return (
        <MarketingLayout title="Free Marketing Tools" description="Free utilities for creators and marketers, powered by MayaOS.">
            <MarketingHero
                eyebrow="Free tools"
                title="Free tools for creators"
                subtitle="No sign-up required. Use them as much as you want — they're powered by MayaOS under the hood."
            />

            <div dir="ltr">
                <Container className="max-w-5xl pb-24 pt-4">
                    <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                        {TOOLS.map(t => (
                            <a
                                key={t.title}
                                href={t.href}
                                target={t.external ? '_blank' : undefined}
                                rel={t.external ? 'noopener noreferrer' : undefined}
                                className="group flex flex-col gap-3 rounded-2xl border border-carbon-200 bg-card p-6 text-start shadow-card transition-all hover:-translate-y-0.5 hover:border-carbon-300 hover:shadow-card-hover"
                            >
                                <h3 className="text-body-lg font-semibold text-carbon-900">{t.title}</h3>
                                <p className="flex-1 text-body-sm leading-relaxed text-carbon-500">{t.blurb}</p>
                                <span className="mt-2 inline-flex items-center gap-1 text-body-sm font-semibold text-carbon-900 transition-colors group-hover:text-brand">
                                    Open tool <ArrowUpRight size={15} />
                                </span>
                            </a>
                        ))}
                    </div>
                </Container>
            </div>
        </MarketingLayout>
    );
}
