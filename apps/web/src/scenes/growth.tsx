'use client';

/** How the business looks from outside: its page with the checks on it, its reviews by mood, its Google score. */
import { Frown, Globe, Meh, Smile } from 'lucide-react';
import { ReactNode, useState } from 'react';
import { Details, Dial, Flow, type Item, LINE, Stage, State, type Stream, Strip, Tree, usePicked } from '@components/Scene';
import { cn } from '@/lib/utils';
import { Option, Row, Tone, useApi, useWords, Words } from '@/modules/kit';
import { useItems } from './rows';

/** Where on a page each check is looked at. */
const ZONES: readonly (readonly [id: string, name: Words, checks: readonly string[]])[] = [
    ['server', ['Behind the page', 'خلف الصفحة'], ['answers', 'https', 'speed', 'robots', 'sitemap']],
    ['head', ['How it is found', 'كيف يجدها الناس'], ['title', 'description', 'indexable', 'sharing', 'schema']],
    ['body', ['What people see', 'ما يراه الزائر'], ['h1', 'content', 'alt', 'mobile']],
    ['foot', ['How they reach you', 'كيف يصلون إليك'], ['contact', 'phone', 'address', 'map', 'social']],
];

export function SiteScene({ audit, texts, children }: { audit: Row; texts: Record<string, { name: Words; fix: Words }>; children: ReactNode }) {
    const { tr, say, num } = useWords();
    const placed = new Set(ZONES.flatMap(([, , keys]) => keys));
    const items: Item[] = (audit.checks as Row[]).map((c) => ({
        id: c.key, title: texts[c.key] ? say(texts[c.key].name) : c.key, status: c.ok ? tr('Passed', 'سليم') : tr('To fix', 'يحتاج إصلاحًا'), tone: c.ok ? 'good' : 'bad',
        note: !c.ok && texts[c.key] ? say(texts[c.key].fix) : undefined, facts: [[tr('Found', 'الموجود'), c.value], [tr('Weight in the score', 'وزنه في الدرجة'), num(c.weight)]],
    }));
    const [item, pick] = usePicked(items);
    const broken = items.filter((i) => i.tone === 'bad').length;
    const host = String(audit.url).replace(/^https?:\/\//, '').replace(/\/$/, '');
    return (
        <Stage
            id="website" label={tr('the page, with what was checked on it', 'الصفحة وعليها نقاط الفحص')} list={children}
            kpis={<Strip items={[
                { label: tr('Out of 100', 'من 100'), value: num(audit.score) }, { label: tr('Found by search', 'محركات البحث'), value: num(audit.seo_score) }, { label: tr('Found nearby', 'البحث المحلي'), value: num(audit.local_score) },
                { label: tr('Still to fix', 'ما يحتاج إصلاحًا'), value: num(broken), note: tr(`of ${num(items.length)} checks`, `من ${num(items.length)} فحصًا`), tone: broken ? 'warn' : 'good' },
            ]} />}
            scene={(
                <div className="overflow-hidden rounded-3xl border border-carbon-200 bg-glass">
                    <div className="flex items-center gap-3 border-b border-carbon-200 bg-carbon-100/70 px-4 py-2.5">
                        <span aria-hidden className="flex gap-1.5">{[3, 0, 1].map((c) => <i key={c} className="size-2.5 rounded-full" style={{ background: LINE[c] }} />)}</span>
                        <span className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-carbon-200 bg-card px-3 py-1 text-xs text-carbon-600"><Globe size={13} aria-hidden className="shrink-0" /><bdi dir="ltr" className="truncate">{host}</bdi></span>
                    </div>
                    <div className="divide-y divide-dashed divide-carbon-200">
                        {ZONES.map(([id, name, keys], z) => {
                            const here = items.filter((i) => keys.includes(i.id) || (z === 0 && !placed.has(i.id)));
                            if (!here.length) return null;
                            const bad = here.filter((i) => i.tone === 'bad').length;
                            return (
                                <div key={id} className="grid gap-3 p-4 sm:grid-cols-[150px_minmax(0,1fr)]">
                                    <div><p className="text-body-sm font-semibold text-carbon-900">{say(name)}</p><p className="text-xs"><State tone={bad ? 'bad' : 'good'}>{bad ? tr(`${num(bad)} to fix`, `${num(bad)} للإصلاح`) : tr('All good', 'كله سليم')}</State></p></div>
                                    <div className="grid gap-2 lg:grid-cols-2">
                                        {here.map((i) => (
                                            <button key={i.id} type="button" aria-pressed={i.id === item?.id} onClick={() => pick(i)} className={cn('flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-2xl border px-3 py-2 text-start text-body-sm transition-colors', i.id === item?.id ? 'border-blaze-400 bg-carbon-100' : 'border-carbon-200 bg-card hover:border-carbon-300')}>
                                                <span className="min-w-0 font-medium text-carbon-900">{i.title}</span><span className="shrink-0 text-xs"><State tone={i.tone}>{i.status}</State></span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
            panel={<><div className="flex justify-center"><Dial size={168} value={audit.score} label={tr('of this page', 'درجة الصفحة')} tone={audit.score < 50 ? 'bad' : undefined} /></div><Details item={item} eyebrow={tr('Check', 'الفحص')} /></>}
        />
    );
}

/** The moods around the average, and what was written in the mood that is picked. */
export function MoodScene({ data, onOpen, children }: { data: Row; onOpen: (id: string) => void; children: ReactNode }) {
    const { tr, num } = useWords();
    const [mood, setMood] = useState<'negative' | 'neutral' | 'positive'>(data.moods.negative ? 'negative' : data.moods.positive ? 'positive' : 'neutral');
    const reviews = useApi<Row>(`/api/records/reviews?sentiment=${mood}`);
    const of = useItems();
    const rows = (reviews.data?.data as Row[] | undefined)?.filter((r) => r.sentiment === mood);
    const items: Item[] = (rows ?? []).map((r) => ({ ...of.reviews(r), onOpen: () => onOpen(r.id), open: tr('Read and answer', 'القراءة والرد') }));
    const [item, pick] = usePicked(items);
    const moods = [['positive', tr('Happy', 'راضون'), Smile, 'good'], ['neutral', tr('In between', 'بين بين'), Meh, 'neutral'], ['negative', tr('Unhappy', 'غير راضين'), Frown, 'bad']] as const;
    return (
        <Stage
            id="reputation" label={tr('what people wrote, by mood', 'ما كتبه الناس حسب المزاج')} list={children}
            scene={(
                <Tree
                    core={{ value: num(data.total), label: tr('opinions in 90 days', 'رأيًا في 90 يومًا') }} active={mood} onBranch={(id) => setMood(id as typeof mood)} leaves={items.length || reviews.error || !data.moods[mood] ? items : null} picked={item?.id} onLeaf={pick}
                    none={tr('Nobody wrote in this mood.', 'لم يكتب أحد بهذا المزاج.')}
                    branches={moods.map(([id, title, icon, tone]) => ({ id, title, icon, tone: data.moods[id] ? tone : 'neutral', value: num(data.moods[id]) }))}
                />
            )}
            panel={(
                <>
                    <div className="flex justify-center"><Dial size={168} value={data.average === null || data.average === undefined ? null : Number(data.average)} max={5} text={data.average ? `${data.average}` : '—'} label={tr('stars out of 5', 'نجوم من 5')} tone={data.average && Number(data.average) < 3 ? 'bad' : undefined} /></div>
                    <Details item={item} eyebrow={tr('Opinion', 'الرأي')} />
                </>
            )}
        />
    );
}

/** What makes the score on one side, what would raise it on the other. Before the first measure there is nothing to draw. */
export const ScoreScene = ({ last, ...rest }: Omit<ScoreProps, 'last'> & { last?: Row }) => (last ? <Score last={last} {...rest} /> : <>{rest.children}</>);
interface ScoreProps {
    last: Row; parts: readonly (readonly [key: string, name: Words, href: string])[]; fixes: { id: string; title: string }[]; tasks: Row[]; levels: { names: readonly Option[]; tones: Record<string, Tone> }; children: ReactNode;
}
function Score({ last, parts, fixes, tasks, levels, children }: ScoreProps) {
    const { tr, say, num, label } = useWords();
    const into: Stream[] = parts.map(([key, name, href]) => {
        const p = last.parts[key];
        return {
            id: `part-${key}`, title: say(name), value: num(p.score), amount: (p.score * p.weight) / 100, status: tr(`${num(p.weight)}% of the score`, `${num(p.weight)}% من الدرجة`), tone: p.score < 40 ? 'warn' : 'neutral',
            facts: [[tr('Adds', 'يضيف'), tr(`${num((p.score * p.weight) / 100)} points`, `${num((p.score * p.weight) / 100)} نقطة`)], [tr('Could add', 'يمكن أن يضيف'), tr(`${num(p.weight)} points`, `${num(p.weight)} نقطة`)]], href: href || undefined,
        };
    });
    const weight = { critical: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;
    const open = tasks.filter((t) => t.status === 'open' || t.status === 'in_progress').sort((a, b) => (weight[a.priority] ?? 4) - (weight[b.priority] ?? 4));
    const out: Stream[] = [
        ...open.map((t): Stream => ({
            id: t.task_id, title: t.title, status: label(levels.names, t.priority), tone: levels.tones[t.priority] ?? 'neutral', note: t.description, facts: [[tr('What it may bring', 'أثره المتوقع'), t.impact_estimate]],
            open: tr('Go to the suggestion', 'إلى الاقتراح'), onOpen: () => document.getElementById('google-tasks')?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
        })),
        ...fixes.map((f): Stream => ({ id: `fix-${f.id}`, title: f.title, status: tr('Missing', 'ناقص'), tone: 'warn' })),
    ];
    const [item, pick] = usePicked<Stream>([...out, ...into]);
    return (
        <Stage
            id="google" label={tr('the score, what makes it and what raises it', 'الدرجة وما يصنعها وما يرفعها')} list={children}
            scene={<Flow core={<Dial value={last.total} label={tr('on Google, out of 100', 'على جوجل من 100')} tone={last.total < 40 ? 'bad' : undefined} />} into={into} out={out} names={[tr('What makes it', 'ما يصنعها'), tr('What raises it', 'ما يرفعها')]} picked={item?.id} onPick={pick} />}
            panel={<Details item={item} eyebrow={item?.id.startsWith('part-') ? tr('Part of the score', 'جزء من الدرجة') : tr('To do', 'للتنفيذ')} />}
        />
    );
}
