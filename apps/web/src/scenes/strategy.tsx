'use client';

/** The plan as a tree: the brand, what it wants, what it talks about, where, and the ideas that wait for a yes. */
import { Check, Compass, Lightbulb, Radio, Target } from 'lucide-react';
import { useState } from 'react';
import { type Item, Details, Tree, usePicked } from '@components/Scene';
import { useTranslation } from '@hooks/useTranslation';

interface Plan { brand_name: string | null; brand_voice: string | null; audience: string | null; goals: string[] | null; pillars: string[] | null; weekly_cadence: number }
interface Idea { id: string; content: string; published_at: string | null; image: { url: string; is_video?: boolean }[] | null; integration?: { identifier: string; name: string } }

export function PlanScene({ plan, channels, drafts }: { plan: Plan; channels: { id: string; name: string; identifier: string }[]; drafts: Idea[] }) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const [branch, setBranch] = useState(drafts.length ? 'ideas' : 'goals');
    const words = (list: string[] | null, key: string, status: string): Item[] => (list ?? []).filter(Boolean).map((text, i) => ({ id: `${key}${i}`, title: text, status, tone: 'neutral' }));
    const leaves: Record<string, Item[]> = {
        goals: words(plan.goals, 'g', tr('Goal', 'هدف')), pillars: words(plan.pillars, 'p', tr('Topic', 'محور')),
        channels: channels.map((c) => ({ id: c.id, title: c.name, status: tr('Connected', 'متصلة'), tone: 'good', owner: c.identifier })),
        ideas: drafts.map((d) => ({
            id: d.id, title: d.content.slice(0, 90) || tr('Post without text', 'منشور بلا نص'), status: tr('Waits for you', 'بانتظارك'), tone: 'warn', owner: d.integration?.name, when: d.published_at?.slice(0, 16).replace('T', ' ') ?? undefined, note: d.content,
            image: d.image?.[0] && !d.image[0].is_video && !d.image[0].url.endsWith('.mp4') ? d.image[0].url : null, open: tr('Go to the decision', 'إلى القرار'), onOpen: () => document.getElementById(`draft-${d.id}`)?.scrollIntoView({ block: 'center' }),
        })),
    };
    const branches = [
        { id: 'goals', title: tr('Goals', 'الأهداف'), icon: Target }, { id: 'pillars', title: tr('Topics', 'المحاور'), icon: Compass }, { id: 'channels', title: tr('Channels', 'القنوات'), icon: Radio }, { id: 'ideas', title: tr('Ideas to approve', 'أفكار للموافقة'), icon: drafts.length ? Lightbulb : Check, tone: drafts.length ? 'warn' as const : undefined },
    ].map((b) => ({ ...b, value: String(leaves[b.id].length) }));
    const [item, pick] = usePicked(leaves[branch]);
    return (
        <div className="mb-6 grid items-start gap-4 min-[1240px]:grid-cols-[minmax(0,1fr)_332px]">
            <div role="region" aria-label={tr('Scene: the plan, from goals to ideas', 'المشهد: الخطة من الأهداف إلى الأفكار')} className="min-w-0">
                <Tree core={{ value: String(plan.weekly_cadence), label: tr('posts a week', 'منشورات في الأسبوع'), lit: 3 }} branches={branches} active={branch} onBranch={setBranch} leaves={leaves[branch]} picked={item?.id} onLeaf={pick} none={tr('Nothing written here yet. Add it in the brief below.', 'لا شيء هنا بعد. أضفه في الملخص بالأسفل.')} />
            </div>
            <aside data-testid="scene-panel" aria-live="polite" className="flex min-w-0 flex-col gap-3 rounded-3xl border border-carbon-200 bg-glass p-4">
                <Details item={item} eyebrow={branches.find((b) => b.id === branch)?.title}>
                    <dl className="space-y-2 border-t border-carbon-100 pt-3 text-body-sm">{([[tr('Brand', 'العلامة'), plan.brand_name], [tr('Speaks to', 'الجمهور'), plan.audience], [tr('Voice', 'النبرة'), plan.brand_voice]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-xs text-carbon-500">{k}</dt><dd dir="auto" className="line-clamp-3 text-carbon-800">{v}</dd></div>)}</dl>
                </Details>
            </aside>
        </div>
    );
}
