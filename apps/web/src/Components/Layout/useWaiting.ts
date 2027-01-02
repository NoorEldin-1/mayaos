import axios from 'axios';
import { useEffect, useState } from 'react';
import { usePage } from '@/lib/inertia';

type Counts = Record<string, { count: number; high: boolean }>;
const FRESH_MS = 90_000;
const kept = new Map<string, { at: number; asked: Promise<Counts> }>();
const NONE: Counts = {};

/** What waits in each section, by its address. Every page draws the frame again, so the answer is kept for a while. */
export function useWaiting(): Counts {
    const { props, url } = usePage();
    const closed = props.sections?.['operations-hub'];
    const workspace = props.blocked || props.seat_paused || props.email_unverified || !props.auth.user || (closed && closed !== 'overflow_read_only') ? null : props.organization?.id;
    const [counts, setCounts] = useState<Counts>(NONE);
    useEffect(() => {
        if (!workspace) return;
        let entry = kept.get(workspace);
        if (!entry || Date.now() - entry.at > FRESH_MS) {
            entry = {
                at: Date.now(),
                asked: axios.get<{ attention?: { href: string; count: number; level: string }[] }>('/api/operations').then((r) => {
                    const all: Counts = {};
                    for (const { href, count, level } of r.data.attention ?? []) {
                        const at = href.split('#')[0];
                        all[at] = { count: (all[at]?.count ?? 0) + count, high: level === 'high' || Boolean(all[at]?.high) };
                    }
                    return all;
                }, () => NONE),
            };
            kept.set(workspace, entry);
        }
        let live = true;
        void entry.asked.then((c) => live && setCounts(c));
        return () => { live = false; };
    }, [workspace, url]);
    return counts;
}
