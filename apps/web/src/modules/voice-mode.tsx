'use client';

/** A spoken conversation with the agent, hands free: it listens until a pause, answers sentence by sentence, and stops when it is spoken over. Everything can be typed as well. */
import axios from 'axios';
import { Mic, MicOff, Send, Square, X } from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { ask, useAgent } from '@stores/useAgent';
import { ActionCard } from './agent-talk';
import { inputClass, useWords } from './kit';
import { messageOf } from './messages';
import { useVoice } from './voice';

type Phase = 'starting' | 'listening' | 'waiting' | 'thinking' | 'speaking';
type MicState = 'on' | 'denied' | 'missing';
interface Line { text: string; sound?: Promise<Blob | null> }

const TICK_MS = 50;
/** How loud speech is, of 1. Over the voice of the agent it has to be louder: a little of that comes back into the microphone. */
const LOUD = 0.045;
const LOUD_OVER = 0.08;
const OVER_MS = 200;
const PAUSE_MS = 1000;
const NOTHING_SAID_MS = 8000;
const LONGEST_MS = 20_000;
/** Shorter pieces, such as "1.", wait for the words after them. */
const SHORTEST_LINE = 12;

/** One microphone for the whole conversation. Without its own echo, the agent does not interrupt itself. */
async function openEars() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const audio = new AudioContext();
    void audio.resume();
    const meter = audio.createAnalyser();
    meter.fftSize = 512;
    audio.createMediaStreamSource(stream).connect(meter);
    const wave = new Uint8Array(meter.fftSize);
    return {
        stream,
        level: () => { meter.getByteTimeDomainData(wave); return Math.sqrt(wave.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / wave.length); },
        mute: (off: boolean) => stream.getAudioTracks().forEach((t) => { t.enabled = !off; }),
        close: () => { stream.getTracks().forEach((t) => t.stop()); void audio.close().catch(() => undefined); },
    };
}
type Ears = Awaited<ReturnType<typeof openEars>>;

export default function VoiceMode({ onClose }: { onClose: () => void }) {
    const { tr, lang } = useWords();
    const voice = useVoice(lang);
    const { thread, busy } = useAgent();
    const [phase, setPhase] = useState<Phase>('starting');
    const [mic, setMic] = useState<MicState>('on');
    const [muted, setMuted] = useState(false);
    const [heard, setHeard] = useState('');
    const [caption, setCaption] = useState('');
    const [trouble, setTrouble] = useState('');
    const [level, setLevel] = useState(0);
    const [text, setText] = useState('');
    const box = useRef<HTMLDivElement>(null);
    /** What the conversation below reads while it runs. */
    const now = useRef({ ears: null as Ears | null, muted: false, typed: null as string | null, stop: () => {} });
    const words = useRef({ tr, lang, voice, onClose });
    words.current = { tr, lang, voice, onClose };

    useEffect(() => {
        const shared = now.current;
        let live = true;
        /** The server speaks better; once it cannot, the browser does. */
        let natural = true;
        let before: Promise<unknown> = Promise.resolve();
        const canHear = () => shared.ears !== null && !shared.muted;

        const understand = async (sound: Blob): Promise<string> => {
            setPhase('thinking');
            const body = new FormData();
            body.append('audio', sound, 'voice');
            try {
                return String((await axios.post<{ text: string }>('/api/agent/transcribe', body)).data.text ?? '');
            } catch (e) {
                if (live) setTrouble(messageOf(e, words.current.lang));
                return '';
            }
        };

        /** What was said until a pause, or what was typed. Empty when it is time to look again. */
        const listen = () => new Promise<string>((resolve) => {
            const ears = canHear() ? shared.ears : null;
            const recorder = ears && new MediaRecorder(ears.stream);
            const parts: Blob[] = [];
            const started = Date.now();
            let spoke = false;
            let last = started;
            setPhase(ears ? 'listening' : 'waiting');
            if (recorder) recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
            recorder?.start();
            const end = (typed: string | null) => {
                clearInterval(timer);
                setLevel(0);
                if (recorder) {
                    recorder.onstop = typed === null ? () => void understand(new Blob(parts, { type: recorder.mimeType || 'audio/webm' })).then(resolve) : null;
                    if (recorder.state !== 'inactive') recorder.stop();
                    else if (typed === null) resolve('');
                }
                if (typed !== null) resolve(typed);
            };
            const timer = setInterval(() => {
                if (!live) return end('');
                if (shared.typed) { const said = shared.typed; shared.typed = null; return end(said); }
                if (!ears) return canHear() ? end('') : undefined;
                if (shared.muted) return end('');
                const at = Date.now();
                const loud = ears.level();
                setLevel(Math.min(1, loud * 6));
                if (loud > LOUD) { spoke = true; last = at; }
                if (spoke ? at - last > PAUSE_MS || at - started > LONGEST_MS : at - started > NOTHING_SAID_MS) end(spoke ? null : '');
            }, TICK_MS);
        });

        const fetchSound = async (line: string): Promise<Blob | null> => {
            if (!natural) return null;
            return axios.post<Blob>('/api/agent/speak', { text: line }, { responseType: 'blob' }).then((r) => r.data, () => { natural = false; return null; });
        };

        /** Asks, and says each sentence as soon as it is there. Ends when all is said, or when the person speaks, types or presses stop. */
        const answer = async (said: string) => {
            setHeard(said); setCaption(''); setTrouble(''); setPhase('thinking');
            const lines: Line[] = [];
            let rest = '';
            let written = false;
            let cut = false;
            let speaking = false;
            let wake = () => {};
            let silence = () => {};
            const load = (line: Line) => (line.sound ??= fetchSound(line.text));
            const add = (line: string) => {
                // Marks of lists and headings are not said.
                const said = line.replace(/[*#`]+|^\s*-\s/gm, '').trim();
                if (cut || !said) return;
                lines.push({ text: said });
                // Only one ahead: what is never heard need not be paid for.
                if (lines.length === 1) void load(lines[0]);
                wake();
            };
            const interrupt = () => { cut = true; silence(); wake(); };
            shared.stop = interrupt;
            let over = 0;
            const watch = setInterval(() => {
                if (!live || shared.typed) return interrupt();
                const loud = canHear() ? shared.ears!.level() : 0;
                setLevel(Math.min(1, loud * 6));
                over = speaking && loud > LOUD_OVER ? over + TICK_MS : 0;
                if (over >= OVER_MS) interrupt();
            }, TICK_MS);

            // The answer before this one may still be on its way, though nobody listens to it any more.
            await before;
            let streamed = false;
            const asked = ask(said, words.current.lang, (delta) => {
                if (delta === null) { rest = ''; streamed = false; lines.length = 0; return; }
                streamed = true;
                rest += delta;
                for (;;) {
                    // A full stop inside a number has no space after it.
                    const at = rest.slice(SHORTEST_LINE).search(/[.!?؟…\n]\s/);
                    if (at < 0) return;
                    add(rest.slice(0, SHORTEST_LINE + at + 1));
                    rest = rest.slice(SHORTEST_LINE + at + 1).trimStart();
                }
            }).then((whole) => {
                if (whole === null) { if (live) setTrouble(words.current.tr('There was no answer. Please try again.', 'لم يصل رد. حاول مرة أخرى.')); }
                else add(streamed ? rest : whole);
                written = true;
                wake();
            });
            before = asked;

            while (!cut) {
                const line = lines.shift();
                if (!line) {
                    if (written) break;
                    await new Promise<void>((resolve) => { wake = resolve; });
                    continue;
                }
                const sound = load(line);
                if (lines[0]) void load(lines[0]);
                const blob = await sound;
                if (cut) break;
                speaking = true;
                setPhase('speaking');
                setCaption((c) => `${c} ${line.text}`.trim());
                const played = blob && (await new Promise<boolean>((resolve) => {
                    const url = URL.createObjectURL(blob);
                    const player = new Audio(url);
                    const end = (ok: boolean) => { URL.revokeObjectURL(url); resolve(ok); };
                    silence = () => { player.pause(); end(true); };
                    player.onended = () => end(true);
                    player.onerror = () => end(false);
                    player.play().catch(() => end(false));
                }));
                if (cut || played) continue;
                natural = false;
                await Promise.race([words.current.voice.speak(line.text), new Promise<void>((resolve) => { silence = resolve; })]);
                if (cut) words.current.voice.stop();
            }
            clearInterval(watch);
            shared.stop = () => {};
            if (live) setLevel(0);
        };

        const run = async () => {
            if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') setMic('missing');
            else {
                const ears = await openEars().catch((e: Error) => { if (live) setMic(e.name === 'NotFoundError' ? 'missing' : 'denied'); return null; });
                if (!live) return ears?.close();
                shared.ears = ears;
                ears?.mute(shared.muted);
            }
            while (live) {
                const said = await listen();
                if (live && said.trim()) await answer(said.trim());
            }
        };
        void run();
        return () => {
            live = false;
            shared.stop();
            shared.ears?.close();
            shared.ears = null;
        };
    }, []);

    useEffect(() => {
        const back = document.activeElement as HTMLElement | null;
        box.current?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') return words.current.onClose();
            if (e.key !== 'Tab') return;
            const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], textarea, input')];
            const at = all.indexOf(document.activeElement as HTMLElement);
            if (e.shiftKey ? at <= 0 : at === all.length - 1) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0)?.focus(); }
        };
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('keydown', onKey); if (back?.isConnected) back.focus(); };
    }, []);

    const flip = () => { now.current.muted = !muted; now.current.ears?.mute(!muted); setMuted(!muted); };
    const write = (e: FormEvent) => { e.preventDefault(); if (!text.trim()) return; now.current.typed = text.trim(); setText(''); };
    const state = {
        starting: tr('Starting…', 'جارٍ البدء…'), listening: tr('Listening…', 'أسمعك…'), thinking: tr('Thinking…', 'يفكر…'), speaking: tr('Speaking. Talk to interrupt.', 'يتحدث الآن. قاطعه بصوتك متى شئت.'),
        waiting: mic === 'on' ? tr('The microphone is off.', 'الميكروفون مغلق.') : tr('Write below, and the answer is read to you.', 'اكتب بالأسفل وسيُقرأ لك الرد.'),
    }[phase];
    const waits = (thread?.cards ?? []).filter((c) => c.status === 'pending');
    return createPortal(
        <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={tr('Voice conversation', 'محادثة صوتية')} className="fixed inset-0 z-[55] flex flex-col bg-card text-carbon-900 outline-none duration-150 animate-in fade-in-0 motion-reduce:animate-none">
            <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
                <h2 className="font-semibold">{tr('Voice conversation', 'محادثة صوتية')}</h2>
                <Button variant="ghost" className="px-2.5" aria-label={tr('End the conversation', 'إنهاء المحادثة')} onClick={onClose}><X size={18} /></Button>
            </header>
            <div className="flex min-h-0 flex-1 flex-col items-center gap-6 overflow-y-auto px-5 py-4 text-center">
                <div aria-hidden className="relative my-auto grid size-40 shrink-0 place-items-center sm:size-48">
                    <span className="absolute inset-0 rounded-full border border-carbon-200 transition-transform duration-100 motion-reduce:transition-none" style={{ transform: `scale(${0.72 + level * 0.28})` }} />
                    <span className={cn('size-24 rounded-full transition-[transform,background-color] duration-100 motion-reduce:transition-none', phase === 'waiting' || phase === 'starting' ? 'bg-carbon-200' : 'bg-carbon-900', phase === 'thinking' && 'animate-pulse motion-reduce:animate-none')} style={{ transform: `scale(${1 + level * 0.25})` }} />
                </div>
                <p role="status" className="text-body-sm font-medium text-carbon-600">{state}</p>
                {mic !== 'on' && <p role="alert" className="max-w-md text-pretty rounded-xl bg-warning-bg px-4 py-3 text-body-sm text-orange-800 dark:text-orange-300">{mic === 'denied' ? tr('The browser does not allow the microphone here. Allow it in the settings of this page and open the conversation again.', 'المتصفح لا يسمح باستخدام الميكروفون هنا. اسمح به من إعدادات الصفحة ثم افتح المحادثة مرة أخرى.') : tr('No microphone was found on this device.', 'لم يُعثر على ميكروفون في هذا الجهاز.')}</p>}
                <div className="mb-auto w-full max-w-xl space-y-3">
                    {heard && <p dir="auto" className="text-body-sm text-carbon-500 [overflow-wrap:anywhere]">{heard}</p>}
                    {caption && <p dir="auto" className="text-pretty text-lg leading-relaxed [overflow-wrap:anywhere]">{caption}</p>}
                    {trouble && <p role="alert" className="text-body-sm text-error">{trouble}</p>}
                    {waits.map((c) => <div key={c.id} className="text-start"><ActionCard card={c} busy={busy} /></div>)}
                </div>
            </div>
            <footer className="mx-auto w-full max-w-xl space-y-3 px-4 pb-5 pt-3">
                <div className="flex flex-wrap justify-center gap-2">
                    {mic === 'on' && <Button variant="secondary" aria-pressed={muted} onClick={flip}>{muted ? <MicOff size={16} /> : <Mic size={16} />}{muted ? tr('Turn the microphone on', 'تشغيل الميكروفون') : tr('Mute', 'كتم الصوت')}</Button>}
                    <Button variant="secondary" disabled={phase !== 'speaking'} onClick={() => now.current.stop()}><Square size={14} />{tr('Stop speaking', 'إيقاف الكلام')}</Button>
                </div>
                <form onSubmit={write} className="flex gap-2">
                    <input dir="auto" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} aria-label={tr('Or write it', 'أو اكتب رسالتك')} placeholder={tr('Or write it', 'أو اكتب رسالتك')} className={cn(inputClass, 'h-10 min-w-0 flex-1')} />
                    <Button type="submit" className="px-3" disabled={!text.trim()} aria-label={tr('Send', 'إرسال')}><Send size={16} className="rtl:-scale-x-100" /></Button>
                </form>
            </footer>
        </div>,
        document.body,
    );
}
