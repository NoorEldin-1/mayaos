'use client';

import axios from 'axios';
import { useCallback, useEffect, useRef, useState } from 'react';
import { post, type Row } from '../kit';
import type { Language } from '@stores/useThemeStore';
import { localize } from '../messages';

export interface Run {
    state: 'idle' | 'running' | 'completed' | 'failed';
    progress: number | null;
    error: string | null;
    version: number | null;
}
const QUICK = 90;

/** Follows the writing of the library to its end, also after the page was opened again. The server says so when a run got stuck. */
export function useLibraryRun(saved: Row | null | undefined, onDone?: (run: Run) => void) {
    const [run, setRun] = useState<Run>(() => ({ state: saved?.status === 'completed' || saved?.status === 'failed' || saved?.status === 'running' ? saved.status : 'idle', progress: null, error: saved?.error ?? null, version: saved?.version ?? null }));
    const turn = useRef(0);
    const done = useRef(onDone);
    useEffect(() => { done.current = onDone; });

    const follow = useCallback(async (job: string) => {
        const mine = ++turn.current;
        setRun((r) => ({ ...r, state: 'running', error: null }));
        for (let i = 0; ; i++) {
            await new Promise((r) => setTimeout(r, i < QUICK ? 2000 : 10_000));
            if (turn.current !== mine) return;
            const answer = await axios.get<Row>(`/api/onboarding/status/${job}`).then((r) => r.data, () => null);
            if (turn.current !== mine) return;
            // A moment without a connection is not the end of the run.
            if (!answer) continue;
            if (answer.ready || answer.status === 'failed') {
                const end: Run = { state: answer.ready ? 'completed' : 'failed', progress: answer.progress_pct, error: answer.error, version: answer.version };
                setRun(end);
                return done.current?.(end);
            }
            setRun((r) => ({ ...r, progress: answer.progress_pct }));
        }
    }, []);

    const start = useCallback(async () => {
        turn.current++;
        setRun((r) => ({ ...r, state: 'running', progress: null, error: null }));
        try {
            await follow((await post('/api/onboarding/generate-prompts')).job_id);
        } catch (e) {
            const message = axios.isAxiosError(e) ? (e.response?.data as { message?: string } | undefined)?.message : undefined;
            setRun((r) => ({ ...r, state: 'failed', error: message ?? null }));
        }
    }, [follow]);

    const job = saved?.status === 'running' ? (saved.job_id as string) : null;
    useEffect(() => {
        if (job) void follow(job);
        return () => { turn.current++; };
    }, [job, follow]);
    return { run, start, follow };
}

/** The names of the failed parts mean nothing to a person; the reason after them does. */
export function reasonOf(error: string | null, lang: Language): string | null {
    if (!error) return null;
    if (!error.startsWith('Required prompt part')) return localize(error, lang);
    const reason = error.split(' — ')[1];
    if (!reason) return null;
    const text = localize(reason, lang);
    return text[0].toUpperCase() + text.slice(1);
}
