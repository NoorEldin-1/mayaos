import axios from 'axios';
import { create } from 'zustand';
import { router } from '@/lib/inertia';
import { localize, messageOf } from '@/modules/messages';
import { useOnScreenStore } from './useOnScreen';
import { startRecording, stopRecording } from './useRecorder';
import type { Language } from './useThemeStore';
import { useToastStore } from './useToastStore';

type Words = readonly [en: string, ar: string];
type Input = Record<string, unknown>;
export interface Done { tool: string; label: Words; status: 'executed' | 'failed' | 'refused' | 'skipped'; about: string | null; text: string | null; href: string | null; detail?: string }
export interface Card { id: string; kind: 'action' | 'plan'; risk: 'safe' | 'risky' | 'critical'; status: string; steps: { tool: string; label: Words; risk: string; input: Input }[]; results: Done[] }
export interface Turn { role: 'user' | 'assistant'; content: string; looked?: Words[]; client?: { action: string; input: Input }[]; cards?: string[] }
export interface Thread { id: string; title: string; messages: Turn[]; pending: Record<string, any>[]; cards: Card[] } // eslint-disable-line @typescript-eslint/no-explicit-any

interface State {
    /** The panel beside every page. */
    open: boolean;
    thread: Thread | null;
    /** What was just asked, and as much of the answer as is here. */
    sent: string | null;
    partial: string;
    busy: string | null;
    draft: string;
    /** Shows the steps before anything is done. */
    planFirst: boolean;
    /** Spoken, over the whole screen. */
    voice: boolean;
}
/** It lives outside the pages, so a conversation goes on while somebody moves through the app. */
export const useAgent = create<State>(() => ({ open: false, thread: null, sent: null, partial: '', busy: null, draft: '', planFirst: false, voice: false }));
const set = useAgent.setState;
const get = useAgent.getState;
const complain = (text: string) => useToastStore.getState().show(text, 'error');

/** The browser's part: it is not asked for again when the conversation is opened later. */
function carryOut(turn: Turn | undefined): void {
    for (const { action, input } of turn?.client ?? []) {
        if (action === 'start_meeting_recording') void startRecording(input.mode === 'screen' ? 'screen' : 'mic');
        else if (action === 'stop_meeting_recording') stopRecording();
        else if (action === 'navigate' && /^\/(?![/\\])/.test(String(input.path))) void router.visit(String(input.path));
    }
}

/** Reads the events one by one. Throws a message that can be shown. */
async function* events(body: object, lang: Language): AsyncGenerator<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const token = /(?:^|; )XSRF-TOKEN=([^;]+)/.exec(document.cookie)?.[1] ?? '';
    const offline = lang === 'ar' ? 'تعذر الوصول إلى الخادم. تأكد من الاتصال ثم حاول مرة أخرى.' : 'The server could not be reached. Check your connection and try again.';
    const res = await fetch('/api/agent/stream', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'X-Requested-With': 'XMLHttpRequest', 'X-XSRF-TOKEN': decodeURIComponent(token) }, body: JSON.stringify(body) }).catch(() => { throw new Error(offline); });
    if (res.status === 401) void router.visit('/login');
    if (!res.ok || !res.body) {
        const said = (await res.json().catch(() => ({}))) as { message?: string; errors?: Record<string, string[]> };
        throw new Error(localize(Object.values(said.errors ?? {})[0]?.[0] ?? said.message ?? '', lang) || (lang === 'ar' ? 'حدث خطأ. حاول مرة أخرى.' : 'Something went wrong. Please try again.'));
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let rest = '';
    for (;;) {
        const { done, value } = await reader.read().catch(() => { throw new Error(offline); });
        if (done) return;
        const parts = (rest + decoder.decode(value, { stream: true })).split('\n\n');
        rest = parts.pop()!;
        for (const part of parts) if (part.startsWith('data:')) yield JSON.parse(part.slice(5)) as Record<string, unknown>;
    }
}

/** Gives the answer, or nothing when it failed; then what was typed is back in the box. `onText` hears it while it is written; null takes back what came so far. */
export async function ask(message: string, lang: Language, onText?: (delta: string | null) => void): Promise<string | null> {
    const { thread, busy, planFirst } = get();
    if (!message.trim() || busy) return null;
    set({ busy: 'say', sent: message, partial: '', draft: '' });
    try {
        let answer: Thread | null = null;
        const page = { path: window.location.pathname + window.location.hash, entity: useOnScreenStore.getState().entity };
        for await (const e of events({ message, language: lang, thread_id: thread?.id ?? null, plan_mode: planFirst, page }, lang)) {
            if (e.delta) { set((s) => ({ partial: s.partial + e.delta })); onText?.(String(e.delta)); }
            if (e.reset) { set({ partial: '' }); onText?.(null); }
            if (e.error) throw new Error(localize(String(e.error), lang));
            if (e.done) answer = e.thread as Thread;
        }
        if (!answer) throw new Error(lang === 'ar' ? 'انقطع الرد. حاول مرة أخرى.' : 'The answer broke off. Please try again.');
        // Somebody may have started another conversation meanwhile; this one stays in the list.
        if (get().thread?.id === thread?.id) set({ thread: answer });
        const last = answer.messages.at(-1);
        carryOut(last);
        return last?.content ?? '';
    } catch (e) {
        complain((e as Error).message);
        set((s) => ({ draft: s.draft || message }));
        return null;
    } finally {
        set({ busy: null, sent: null, partial: '' });
    }
}

const work = async (key: string, lang: Language, run: () => Promise<{ data: Thread }>): Promise<void> => {
    if (get().busy) return;
    set({ busy: key });
    try {
        set({ thread: (await run()).data });
    } catch (e) {
        complain(messageOf(e, lang));
        // Decided in another tab, or too late: show how it stands now.
        const id = get().thread?.id;
        if (id && key !== id) await axios.get<Thread>(`/api/agent/threads/${id}`).then((r) => set({ thread: r.data }), () => undefined);
    } finally {
        set({ busy: null });
    }
};
export const openThread = (id: string, lang: Language) => work(id, lang, () => axios.get<Thread>(`/api/agent/threads/${id}`));
/** A yes or a no to one card. */
export const answerCard = (card: string, accept: boolean, lang: Language) => work(`${accept ? 'yes' : 'no'}:${card}`, lang, () => axios.post<Thread>(`/api/agent/threads/${get().thread!.id}/actions/${card}`, { accept }));
/** The same for changes of records. */
export const decide = (accept: boolean, lang: Language) => work(accept ? 'yes' : 'no', lang, () => axios.post<Thread>(`/api/agent/threads/${get().thread!.id}/decide`, { accept, language: lang }));
export const newThread = () => set({ thread: null });
