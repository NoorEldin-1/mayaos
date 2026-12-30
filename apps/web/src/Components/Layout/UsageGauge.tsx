import axios from 'axios';
import { useEffect, useState } from 'react';
import { Link, usePage } from '@/lib/inertia';
import { useWords } from '@/modules/kit';
import { cn } from '@/lib/utils';

interface Gauge {
    percent_used: number | null;
    status: 'ok' | 'warning' | 'exhausted';
    meter: { used: number; limit: number | null; percent_used: number | null; status: Gauge['status']; overage_units: number } | null;
}
const FRESH_MS = 60_000;
const kept = new Map<string, { at: number; asked: Promise<Gauge | null> }>();

/** Every page draws the frame again: the answer is kept for a minute. */
function useGauge(section: string): Gauge | null {
    const { props } = usePage();
    const workspace = props.blocked ? null : props.organization?.id;
    const [gauge, setGauge] = useState<Gauge | null>(null);
    useEffect(() => {
        if (!workspace) return;
        const key = `${workspace}:${section}`;
        let entry = kept.get(key);
        if (!entry || Date.now() - entry.at > FRESH_MS) {
            entry = { at: Date.now(), asked: axios.get<Gauge>(`/api/usage/mine/gauge?section=${section}`).then((r) => r.data, () => null) };
            kept.set(key, entry);
        }
        let live = true;
        void entry.asked.then((g) => live && setGauge(g));
        return () => { live = false; };
    }, [workspace, section]);
    return gauge;
}

const TONE = { ok: 'bg-carbon-900', warning: 'bg-warning', exhausted: 'bg-error' };
const pill = 'inline-flex h-8 shrink-0 items-center gap-2 rounded-full border border-carbon-200 bg-card px-3 text-xs font-medium tabular-nums text-carbon-700 hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30';

/** The AI of the month, on top of every page. Nothing is shown to a workspace without a limit. */
export default function UsageGauge() {
    const { tr, num } = useWords();
    const gauge = useGauge('');
    if (!gauge || gauge.percent_used === null) return null;
    const { percent_used: used, status } = gauge;
    return (
        <Link href="/usage" className={cn(pill, 'max-sm:border-0 max-sm:px-2')} title={tr('AI used this month', 'الذكاء الاصطناعي المستخدم هذا الشهر')} aria-label={tr(`AI used this month: ${num(used)}%`, `الذكاء الاصطناعي المستخدم هذا الشهر: ${num(used)}%`)}>
            <span className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-carbon-100 sm:block"><span className={cn('block h-full rounded-full', TONE[status])} style={{ width: `${used}%` }} /></span>
            <span aria-hidden>{num(used)}%</span>
        </Link>
    );
}

/** Beside the title of a section: what it counts, or else the AI of the workspace. */
export function SectionUsage({ section }: { section: string }) {
    const { tr, num } = useWords();
    const gauge = useGauge(section);
    if (!gauge) return null;
    const { meter } = gauge;
    if (meter && meter.limit !== null) {
        return (
            <Link href="/usage#plan" className={pill} aria-label={tr(`This month: ${num(meter.used)} of ${num(meter.limit)}`, `هذا الشهر: ${num(meter.used)} من ${num(meter.limit)}`)}>
                <span className={cn('size-1.5 rounded-full', TONE[meter.status])} />
                <bdi dir="ltr">{num(meter.used)} / {num(meter.limit)}</bdi>
                {meter.overage_units > 0 && <span className="text-error" dir="ltr">+{num(meter.overage_units)}</span>}
            </Link>
        );
    }
    if (gauge.percent_used === null) return null;
    return <Link href="/usage#plan" className={pill}><span className={cn('size-1.5 rounded-full', TONE[gauge.status])} />{tr(`AI ${num(gauge.percent_used)}%`, `الذكاء الاصطناعي ${num(gauge.percent_used)}%`)}</Link>;
}
