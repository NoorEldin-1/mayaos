'use client';

/** The health of the work on a dial, what comes in on one side, and what goes on inside on the other. */
import { useState } from 'react';
import { Details, Dial, Flow, Stage, type Stream } from '@components/Scene';
import { usePage } from '@/lib/inertia';
import { Row, useApi, useWords, Words } from '@/modules/kit';

/** Work that comes from outside; the rest is the workspace's own. */
const COMES_IN = ['conversations', 'intake', 'support', 'calls', 'mentions'];

export function CenterScene({ data, names, show }: { data: Row; names: Record<string, [label: Words, sub: Words]>; show: (key: string, n: number) => string }) {
    const { tr, say, num } = useWords();
    const closed = usePage().props.sections?.['operations-hub'];
    const { data: work } = useApi<Row>(closed && closed !== 'overflow_read_only' ? null : '/api/operations');
    const scores = ((work?.health ?? []) as Row[]).filter((h) => h.score !== null);
    const health = scores.length ? Math.round(scores.reduce((s, h) => s + h.score, 0) / scores.length) : null;
    const weak = [...scores].sort((a, b) => a.score - b.score)[0];
    const waits = (href: string) => data.attention.filter((a: Row) => a.href.split('#')[0] === href.split('#')[0]).reduce((s: number, a: Row) => s + a.count, 0) as number;
    const all: Stream[] = data.pulse.map((p: Row): Stream => {
        const late = p.key === 'intake' ? data.waiting : waits(p.href);
        return { id: p.key, title: say(names[p.key][0]), value: show(p.key, p.value), status: late ? tr(`${num(late)} waiting`, `${num(late)} بالانتظار`) : say(names[p.key][1]), tone: late ? 'warn' : 'neutral', href: p.href, open: tr('Open the section', 'فتح القسم'), note: say(names[p.key][1]) };
    });
    const [id, setId] = useState<string | null>(null);
    const item = all.find((s) => s.id === id) ?? all.find((s) => s.tone === 'warn') ?? all[0];
    if (!all.length) return null;
    return (
        <Stage
            id="center" label={tr('The health of the work', 'صحة العمل')}
            scene={(
                <Flow
                    core={<Dial value={health} text={health === null ? undefined : `${num(health)}`} label={tr('Health of the work, out of 100', 'صحة العمل من 100')} note={weak && weak.score < 100 ? tr(`lowest section: ${num(weak.score)}`, `أقل قسم: ${num(weak.score)}`) : undefined} tone={health !== null && health < 60 ? 'bad' : undefined} size={200} />}
                    into={all.filter((s) => COMES_IN.includes(s.id))} out={all.filter((s) => !COMES_IN.includes(s.id))}
                    names={[tr('Comes in', 'الوارد'), tr('Inside', 'الداخل')]} picked={item?.id} onPick={(s) => setId(s.id)}
                />
            )}
            panel={<Details item={item} eyebrow={tr('Live count', 'العدد الآن')} />}
        />
    );
}
