'use client';

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Head, Link } from '@/lib/inertia';
import axios from 'axios';
import { AlertCircle, ArrowLeft, Check, CheckCheck, CheckCircle2, Clock, FileText, Inbox as InboxIcon, Loader2, MailPlus, Mic, MoreHorizontal, Paperclip, Plus, RotateCcw, Send, Smile, Sparkles, Video, X } from 'lucide-react';
import AppLayout from '@components/Layout/AppLayout';
import {
    AvatarWithChannel, channelName, ChannelRail, ContactAvatar, ConversationList, InsightsPanel, NO_MORE,
    agoLabel, timeOf, useDismiss, type Account, type Conversation, type InboxFilter, type More,
} from '@components/Inbox/parts';
import { AgentBar, AiInsights, SuggestButton, Templates } from '@components/Inbox/ai';
import { Designed, EmailHead, NewMessage, omni, ReadinessBanner } from '@components/Inbox/more';
import { useTranslation } from '@hooks/useTranslation';
import { useDialogs, useRun, useWords } from '@/modules/kit';
import { localize } from '@/modules/messages';
import { cn } from '@/lib/utils';

/*
 * Omnichannel inbox in the MayaOS layout: channel rail · conversation list ·
 * thread · details/insights panel. All data and actions are this app's real
 * inbox API; its AI parts live in Components/Inbox/ai.
 */

interface Message {
    id: string;
    direction: 'in' | 'out';
    type: string;
    body: string | null;
    attachments: { url?: string; kind?: string; name?: string; size?: number }[] | null;
    status: string;
    error: string | null;
    by_ai?: boolean;
    subject?: string | null;
    has_html?: boolean;
    from?: string | null;
    to?: string | null;
    /** "comment" for what was written in public. */
    source?: string | null;
    created_at: string | null;
}

// Loaded on first use only — the emoji set is large and most sessions never
// open it. `native` styling renders system glyphs instead of fetching sprite
// images from a CDN, which the app's CSP would block anyway.
const EmojiPicker = lazy(() => import('emoji-picker-react'));

const dayKey = (iso: string | null) => (iso ? new Date(iso).toDateString() : '');

/**
 * Voice-note encoding.
 *
 * Browsers record WebM/Opus (Chrome) or OGG (Firefox), which no Meta channel
 * accepts, and this server has no ffmpeg to convert with — so the audio is
 * re-encoded in the browser. There is no single format all three take:
 *
 *   WhatsApp  aac, m4a/mp4, mp3, amr, ogg-opus   (no wav)
 *   Messenger mp3, m4a, wav, aac, ogg
 *   Instagram aac, m4a, wav, mp4                 (no mp3)
 *
 * So: use the recorder's own mp4/aac when the browser can produce it (accepted
 * everywhere), otherwise pick per channel — wav for Instagram, mp3 elsewhere.
 */

/**
 * Decode to mono 16-bit PCM. `targetRate` resamples (cheap decimation, fine for
 * mp3 where lame filters anyway); omit it to keep the original rate, which is
 * what wav uses — players are far less forgiving of odd rates there.
 */
async function toMonoPcm(blob: Blob, targetRate?: number) {
    const ctx     = new AudioContext();
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    await ctx.close();

    const channels = decoded.numberOfChannels;
    const left     = decoded.getChannelData(0);
    const right    = channels > 1 ? decoded.getChannelData(1) : null;

    const rate   = targetRate ?? decoded.sampleRate;
    const ratio  = decoded.sampleRate / rate;
    const length = Math.floor(decoded.length / ratio);
    const pcm    = new Int16Array(length);

    for (let i = 0; i < length; i++) {
        const src   = ratio === 1 ? i : Math.floor(i * ratio);
        const mixed = right ? (left[src] + right[src]) / 2 : left[src];
        const c     = Math.max(-1, Math.min(1, mixed));
        pcm[i]      = c < 0 ? c * 0x8000 : c * 0x7fff;
    }

    return { pcm, sampleRate: rate };
}

async function encodeMp3(blob: Blob): Promise<Blob> {
    const { Mp3Encoder } = await import('@breezystack/lamejs');
    const { pcm, sampleRate } = await toMonoPcm(blob, 24000);

    const encoder = new Mp3Encoder(1, sampleRate, 64);
    const chunks: Uint8Array[] = [];

    for (let i = 0; i < pcm.length; i += 1152) {
        const chunk = encoder.encodeBuffer(pcm.subarray(i, i + 1152));
        if (chunk.length) chunks.push(new Uint8Array(chunk));
    }
    const tail = encoder.flush();
    if (tail.length) chunks.push(new Uint8Array(tail));

    return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
}

/** Instagram rejects mp3 but takes wav, and wav needs no encoder — just a header. */
async function encodeWav(blob: Blob): Promise<Blob> {
    // Keep the recorder's native rate: downsampling here produced files whose
    // duration/playback Instagram's player would not honour.
    const { pcm, sampleRate } = await toMonoPcm(blob);

    const buffer = new ArrayBuffer(44 + pcm.length * 2);
    const view   = new DataView(buffer);
    const put    = (off: number, s: string) => {
        for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };

    put(0, 'RIFF');
    view.setUint32(4, 36 + pcm.length * 2, true);
    put(8, 'WAVE');
    put(12, 'fmt ');
    view.setUint32(16, 16, true);        // PCM chunk size
    view.setUint16(20, 1, true);         // format = PCM
    view.setUint16(22, 1, true);         // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // byte rate
    view.setUint16(32, 2, true);         // block align
    view.setUint16(34, 16, true);        // bits per sample
    put(36, 'data');
    view.setUint32(40, pcm.length * 2, true);

    new Int16Array(buffer, 44).set(pcm);

    return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Renders a message attachment inline. Voice notes and video arrive from Meta as
 * mp4 over a range-capable CDN, so they play in place — a plain link would force
 * a download, which is not how a chat should behave.
 */
function Attachment({ url, kind, name, outbound }: { url: string; kind?: string; name?: string; outbound: boolean }) {
    if (kind === 'image' || kind === 'sticker') {
        return (
            <a href={url} target="_blank" rel="noreferrer" className="mb-1.5 block">
                <img src={url} alt={name ?? ''} className="max-h-52 max-w-full rounded-lg object-cover" />
            </a>
        );
    }
    if (kind === 'audio') {
        return <audio controls preload="metadata" src={url} className="mb-1.5 h-[38px] w-[240px] max-w-full" />;
    }
    if (kind === 'video') {
        return <video controls preload="metadata" src={url} className="mb-1.5 max-h-[280px] max-w-full rounded-lg" />;
    }
    return (
        <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className={cn('mb-1.5 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs', outbound ? 'bg-carbon-0/10 hover:bg-carbon-0/20' : 'bg-muted hover:bg-accent')}
        >
            <Paperclip className="size-3.5 shrink-0" />
            <bdi className="truncate underline">{name ?? kind ?? 'file'}</bdi>
        </a>
    );
}


/* ------------------------------------------------------------------- page */

export default function Inbox() {
    const { t, lang } = useTranslation();
    const { tr } = useWords();
    const { busy, run } = useRun();

    const [accounts, setAccounts]           = useState<Account[]>([]);
    const [labelSet, setLabelSet]           = useState<string[]>([]);
    const [conversations, setConversations] = useState<Conversation[]>([]);
    const [messages, setMessages]           = useState<Message[]>([]);
    const [selected, setSelected]           = useState<Conversation | null>(null);

    const [account, setAccount]   = useState<string>('all');
    const [filters, setFilters]   = useState<string[]>([]);
    // Another section may open the inbox on one person: /inbox?search=Sara
    const [search, setSearch]     = useState(() => (typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('search') ?? new URLSearchParams(window.location.search).get('lead') ?? '')));
    const [loading, setLoading]   = useState(true);
    const [loadingThread, setLoadingThread] = useState(false);
    const [draft, setDraft]       = useState('');
    const [error, setError]       = useState<string | null>(null);
    const [composeOpen, setComposeOpen]   = useState(false);
    const [uploading, setUploading]       = useState(false);
    // Attachments staged in the composer — held until Send so a caption can be
    // typed alongside them, the way the native apps behave.
    const [staged, setStaged] = useState<{ url: string; kind: string; name: string }[]>([]);
    // Voice-note recording
    const [emojiOpen, setEmojiOpen] = useState(false);
    const [, setClockTick] = useState(0);
    const [recording, setRecording] = useState(false);
    const [recordSecs, setRecordSecs] = useState(0);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef   = useRef<Blob[]>([]);
    const cancelRef   = useRef(false);
    const tickRef     = useRef<ReturnType<typeof setInterval> | null>(null);
    const waveRef     = useRef<HTMLCanvasElement>(null);
    const frameRef    = useRef<number | null>(null);
    const audioCtxRef = useRef<AudioContext | null>(null);

    // Layout state (MayaOS inbox): All / Unread / Active quick filter, the
    // details panel, and the one-pane-at-a-time view on mobile.
    const [quick, setQuick] = useState<InboxFilter>('all');
    const [more, setMore] = useState<More>(NO_MORE);
    const [insightsOpen, setInsightsOpen] = useState(
        () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1536px)').matches,
    );
    const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const menuRef = useDismiss(menuOpen, useCallback(() => setMenuOpen(false), []));
    // "Mark as unread" is a reminder kept in this browser tab only (the server
    // marks a thread read when it is opened); opening the thread clears it.
    const [unreadMarks, setUnreadMarks] = useState<Set<string>>(new Set());

    const selectedRef = useRef<string | null>(null);
    const threadRef   = useRef<HTMLDivElement>(null);
    const fileRef     = useRef<HTMLInputElement>(null);
    const replyRef    = useRef<HTMLTextAreaElement>(null);
    const dialogs     = useDialogs();
    // Typing relay: last time we told the platform we're typing, plus the timer
    // that clears the indicator once the agent pauses.
    const typingSentAt = useRef(0);
    const typingStop   = useRef<ReturnType<typeof setTimeout> | null>(null);

    selectedRef.current = selected?.id ?? null;

    /* ---------------------------------------------------------- data load */

    const loadAccounts = useCallback(async () => {
        const res = await axios.get('/api/inbox/accounts');
        setAccounts(res.data.accounts ?? []);
        setLabelSet(res.data.labels ?? []);
    }, []);

    const loadConversations = useCallback(async () => {
        const res = await axios.get('/api/inbox/conversations', {
            params: {
                account: account === 'all' ? undefined : account,
                labels:  filters.length ? filters : undefined,
                search:  search || undefined,
                assignee: more.assignee || undefined, sentiment: more.sentiment || undefined, status: more.status || undefined,
            },
        });
        setConversations(res.data.conversations ?? []);
    }, [account, filters, search, more]);

    useEffect(() => {
        loadAccounts().finally(() => setLoading(false));
    }, [loadAccounts]);

    useEffect(() => {
        const id = setTimeout(() => { loadConversations(); }, search ? 300 : 0);
        return () => clearTimeout(id);
    }, [loadConversations, search]);

    const openConversation = useCallback(async (conversation: Conversation) => {
        setSelected(conversation);
        setMobileThreadOpen(true);
        setUnreadMarks(prev => { if (!prev.has(conversation.id)) return prev; const next = new Set(prev); next.delete(conversation.id); return next; });
        setLoadingThread(true);
        setError(null);
        // A draft attachment belongs to the conversation it was staged in.
        setStaged([]);
        setDraft('');
        try {
            const res = await axios.get(`/api/inbox/conversations/${conversation.id}/messages`);
            setMessages(res.data.messages ?? []);
            setSelected(res.data.conversation ?? conversation);
            setConversations(prev => prev.map(c => c.id === conversation.id ? { ...c, unread_count: 0 } : c));
        } finally {
            setLoadingThread(false);
        }
    }, []);

    /* ------------------------------------------------------- live updates */

    /**
     * Polling keeps the inbox live. Pauses while the tab is hidden.
     *
     * Rather than refetching the thread blindly, each tick asks a tiny digest
     * endpoint whether anything changed. That keeps a 1s cadence cheap and only
     * pulls the heavy payloads when there is genuinely something new.
     */
    useEffect(() => {
        let stopped = false;
        const seen = { latest: '', lastMessageId: '', ai: '' };

        const timer = setInterval(async () => {
            if (document.hidden || stopped) return;

            const id = selectedRef.current;
            try {
                const { data } = await axios.get('/api/inbox/state', {
                    params: { conversation_id: id ?? undefined },
                });
                if (stopped) return;

                // Cleared away or joined with another one, here or by a colleague.
                if (id && data.conversation_ai === null) {
                    if (selectedRef.current !== id) return;
                    setSelected(null);
                    setMessages([]);
                    setMobileThreadOpen(false);
                    return;
                }

                // New message in the conversation that's currently open.
                const ai = `${id}|${data.conversation_ai ?? ''}`;
                if (id && ((data.conversation_last_message_id && data.conversation_last_message_id !== seen.lastMessageId) || ai !== seen.ai)) {
                    seen.lastMessageId = data.conversation_last_message_id;
                    seen.ai = ai;
                    const r = await axios.get(`/api/inbox/conversations/${id}/messages`);
                    if (!stopped && selectedRef.current === id) {
                        const server: Message[] = r.data.messages ?? [];
                        // Keep any optimistic bubble still in flight, otherwise it
                        // would disappear and pop back when the send resolves.
                        setMessages(prev => [
                            ...server,
                            ...prev.filter(m => m.id.startsWith('pending-')),
                        ]);
                        if (r.data.conversation) setSelected(r.data.conversation);
                    }
                }

                // Anything moved anywhere → refresh the list.
                const latest = `${data.latest ?? ''}|${data.total ?? 0}|${data.unread ?? 0}`;
                if (latest !== seen.latest) {
                    seen.latest = latest;
                    loadConversations();
                }
            } catch { /* transient — next tick retries */ }
        }, 1000);

        return () => { stopped = true; clearInterval(timer); };
    }, [loadConversations]);

    /* Re-render periodically so the "last message N ago" label keeps counting up
       even when nothing else changes. */
    useEffect(() => {
        const timer = setInterval(() => setClockTick(n => n + 1), 30000);
        return () => clearInterval(timer);
    }, []);

    /* keep the thread scrolled to the newest message */
    useEffect(() => {
        const el = threadRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [messages, selected?.id]);

    /* -------------------------------------------------------- interaction */

    /**
     * Optimistic send: the bubble appears immediately with a "sending" state and
     * the box clears, so composing never blocks on the round-trip to Meta. The
     * placeholder is then reconciled with the real message, or marked failed.
     */
    const send = async () => {
        const conversation = selected;
        if (!conversation) return;

        const body        = draft.trim();
        const attachments = staged.map(({ url, kind, name }) => ({ url, kind, name }));
        if (!body && !attachments.length) return;

        const tempId = `pending-${Date.now()}`;
        const optimistic: Message = {
            id: tempId,
            direction: 'out',
            type: attachments.length ? attachments[0].kind : 'text',
            body: body || null,
            attachments: attachments.length ? attachments : null,
            status: 'sending',
            error: null,
            created_at: new Date().toISOString(),
        };

        setMessages(prev => [...prev, optimistic]);
        setDraft('');
        setStaged([]);
        setError(null);

        // The message itself supersedes the typing indicator.
        if (typingStop.current) clearTimeout(typingStop.current);
        signalTyping(false);

        try {
            const res = await axios.post(`/api/inbox/conversations/${conversation.id}/messages`, {
                body: body || undefined,
                // Omit entirely when empty rather than posting [], which would be
                // stored as an empty attachment list on a plain text message.
                attachments: attachments.length ? attachments : undefined,
            });
            setMessages(prev => prev.map(m => m.id === tempId ? res.data.message : m));
            changeSelected(conversation.id, { ai_draft: null, ai_handover: null, ai_quiet: true, status: 'open' });
        } catch (e: unknown) {
            const msg = axios.isAxiosError(e)
                ? (e.response?.data as { message?: { error?: string } })?.message?.error
                : null;
            setError(msg ? localize(msg, lang) : t('inbox.sendFailed'));
            setMessages(prev => prev.map(m =>
                m.id === tempId ? { ...m, status: 'failed', error: msg ?? null } : m));
        }
    };

    /**
     * Live level meter while recording — bars driven by the mic's actual
     * amplitude, scrolling right to left like a voice-note waveform.
     */
    const startWaveform = (stream: MediaStream) => {
        const ctx      = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);

        audioCtxRef.current = ctx;
        const buffer = new Uint8Array(analyser.fftSize);
        const levels: number[] = [];

        // A new bar every ~90ms (60/sec is unreadable), but the strip is drawn
        // every frame and slid by the fraction of a bar elapsed since the last
        // sample — otherwise it would hop a whole bar-width at a time and look
        // like stutter rather than motion. Peak-hold between samples so a short
        // syllable still registers.
        const SAMPLE_MS = 90;
        const barW = 2, gap = 3, step = barW + gap;
        let lastSample = 0;
        let peak = 0;

        const draw = (now: number) => {
            const canvas = waveRef.current;
            const g      = canvas?.getContext('2d');
            if (!canvas || !g) { frameRef.current = requestAnimationFrame(draw); return; }

            // Match the backing store to the element's real size so bars stay
            // crisp instead of being stretched by the browser.
            const dpr = window.devicePixelRatio || 1;
            const cssW = canvas.clientWidth || 320;
            const cssH = canvas.clientHeight || 36;
            if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
                canvas.width  = Math.round(cssW * dpr);
                canvas.height = Math.round(cssH * dpr);
            }
            g.setTransform(dpr, 0, 0, dpr, 0, 0);

            analyser.getByteTimeDomainData(buffer);

            let sum = 0;
            for (let i = 0; i < buffer.length; i++) {
                const v = (buffer[i] - 128) / 128;
                sum += v * v;
            }
            peak = Math.max(peak, Math.min(1, Math.sqrt(sum / buffer.length) * 3.4));

            if (!lastSample) lastSample = now;
            if (now - lastSample >= SAMPLE_MS) {
                levels.push(peak);
                peak = 0;
                lastSample = now;
            }

            // Keep one extra bar beyond the visible strip so the one sliding out
            // on the left doesn't vanish mid-travel.
            const visible = Math.floor(cssW / step) + 2;
            if (levels.length > visible) levels.splice(0, levels.length - visible);

            // 0..1 through the current sample window → sub-bar scroll offset.
            const progress = Math.min(1, (now - lastSample) / SAMPLE_MS);

            g.clearRect(0, 0, cssW, cssH);
            g.fillStyle = '#22c55e';
            levels.forEach((level, i) => {
                const h = Math.max(3, level * cssH);
                const x = cssW - (levels.length - i) * step - progress * step;
                if (x + barW < 0) return;
                g.beginPath();
                g.roundRect(x, (cssH - h) / 2, barW, h, 1);
                g.fill();
            });

            frameRef.current = requestAnimationFrame(draw);
        };

        frameRef.current = requestAnimationFrame(draw);
    };

    const stopWaveform = () => {
        if (frameRef.current) cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
        audioCtxRef.current?.close().catch(() => {});
        audioCtxRef.current = null;
    };

    /** Upload an already-prepared file and stage it. */
    const uploadAndStage = async (file: File, kind: string) => {
        const form = new FormData();
        form.append('file', file);
        const res = await axios.post('/api/media/upload', form);
        setStaged(prev => [...prev, { url: res.data.url, kind, name: res.data.name ?? file.name }]);
    };

    const startRecording = async () => {
        setError(null);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

            // mp4/aac is the only container every channel accepts, so use it when
            // the browser can record it and skip re-encoding entirely. Some
            // builds only advertise support for the fully-qualified codec string,
            // so try both spellings before giving up.
            const native = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/aac']
                .find(type => MediaRecorder.isTypeSupported?.(type)) ?? '';
            const recorder = native ? new MediaRecorder(stream, { mimeType: native }) : new MediaRecorder(stream);

            chunksRef.current = [];
            cancelRef.current = false;
            recorder.ondataavailable = e => { if (e.data.size) chunksRef.current.push(e.data); };

            startWaveform(stream);

            recorder.onstop = async () => {
                stream.getTracks().forEach(t => t.stop());
                stopWaveform();
                if (tickRef.current) clearInterval(tickRef.current);
                setRecording(false);
                setRecordSecs(0);

                if (cancelRef.current || chunksRef.current.length === 0) return;

                setUploading(true);
                try {
                    const raw = new Blob(chunksRef.current, { type: recorder.mimeType });

                    const channel = selected?.channel;

                    let file: File;
                    if (channel === 'whatsapp') {
                        // WhatsApp fetches the link and checks its Content-Type,
                        // rejecting an audio message that is not served as audio.
                        // Our storage only serves mp3 (audio/mpeg) correctly —
                        // an m4a would come back as octet-stream — so always
                        // encode mp3 here even when the browser could do mp4.
                        file = new File([await encodeMp3(raw)], `voice-${Date.now()}.mp3`, { type: 'audio/mpeg' });
                    } else if (native) {
                        file = new File([raw], `voice-${Date.now()}.m4a`, { type: 'audio/mp4' });
                    } else if (channel === 'instagram') {
                        // Instagram refuses mp3; wav is the format it and the
                        // browser can both handle without an extra encoder.
                        file = new File([await encodeWav(raw)], `voice-${Date.now()}.wav`, { type: 'audio/wav' });
                    } else {
                        file = new File([await encodeMp3(raw)], `voice-${Date.now()}.mp3`, { type: 'audio/mpeg' });
                    }

                    await uploadAndStage(file, 'audio');
                } catch {
                    setError(t('inbox.recordFailed'));
                } finally {
                    setUploading(false);
                }
            };

            recorder.start();
            recorderRef.current = recorder;
            setRecording(true);
            setRecordSecs(0);
            tickRef.current = setInterval(() => setRecordSecs(s => s + 1), 1000);
        } catch (e: unknown) {
            stopWaveform();
            // Distinguish the causes — "denied" is misleading when the real
            // problem is no microphone, or a policy blocking it before any prompt.
            const name = (e as { name?: string })?.name;
            setError(
                name === 'NotFoundError' || name === 'DevicesNotFoundError'
                    ? t('inbox.micMissing')
                    : name === 'NotAllowedError' || name === 'PermissionDeniedError'
                        ? t('inbox.micDenied')
                        : t('inbox.micBlocked'),
            );
        }
    };

    const stopRecording = (cancel: boolean) => {
        cancelRef.current = cancel;
        recorderRef.current?.stop();
        recorderRef.current = null;
    };

    /** Upload and hold in the composer — sending happens when the agent hits Send. */
    const attach = async (file: File) => {
        setUploading(true);
        setError(null);
        try {
            const form = new FormData();
            form.append('file', file);
            const res = await axios.post('/api/media/upload', form);

            const ext  = res.data.ext ?? '';
            const kind = /(mp4|mov|avi)$/i.test(ext) ? 'video'
                : /(jpg|jpeg|png|gif|webp)$/i.test(ext) ? 'image'
                : /(mp3|ogg|wav|m4a)$/i.test(ext) ? 'audio' : 'file';

            setStaged(prev => [...prev, { url: res.data.url, kind, name: res.data.name ?? file.name }]);
        } catch {
            setError(t('inbox.attachFailed'));
        } finally {
            setUploading(false);
            if (fileRef.current) fileRef.current.value = '';
        }
    };

    /**
     * Relay "agent is typing" to the customer. Meta only accepts this one way —
     * it never tells us when the customer is typing — and the indicator lapses
     * on its own after ~10s, so refresh it at most every 8s while composing.
     */
    const signalTyping = (isTyping: boolean) => {
        const id = selectedRef.current;
        if (!id) return;

        const now = Date.now();
        // First keystroke fires immediately; then refresh before Meta's ~10s lapse.
        if (isTyping && now - typingSentAt.current < 5000) return;
        typingSentAt.current = isTyping ? now : 0;

        axios.post(`/api/inbox/conversations/${id}/typing`, { typing: isTyping })
            .catch(() => { /* cosmetic — ignore */ });
    };

    const onDraftChange = (value: string) => {
        setDraft(value);
        if (!value.trim()) return;

        signalTyping(true);
        if (typingStop.current) clearTimeout(typingStop.current);
        typingStop.current = setTimeout(() => signalTyping(false), 3000);
    };

    const changeSelected = (id: string, part: Partial<Conversation>) => setSelected(prev => (prev?.id === id ? { ...prev, ...part } : prev));

    /** Puts a suggested text in the box, where a person reads it before sending. */
    const fillReply = (id: string, text: string) => {
        if (selectedRef.current !== id) return;
        setDraft(text);
        replyRef.current?.focus();
    };

    const openTemplates = () => {
        const conversation = selected;
        if (!conversation) return;
        dialogs.open(t('inbox.templates'), <Templates c={conversation} onSent={message => {
            dialogs.close();
            if (selectedRef.current === conversation.id) setMessages(prev => (prev.some(m => m.id === message.id) ? prev : [...prev, message as unknown as Message]));
            changeSelected(conversation.id, { ai_draft: null, ai_handover: null, ai_quiet: true });
        }} />);
    };

    const toggleLabel = async (label: string) => {
        if (!selected) return;
        const next = selected.labels.includes(label)
            ? selected.labels.filter(l => l !== label)
            : [...selected.labels, label];

        setSelected({ ...selected, labels: next });
        setConversations(prev => prev.map(c => c.id === selected.id ? { ...c, labels: next } : c));
        await axios.patch(`/api/inbox/conversations/${selected.id}/labels`, { labels: next });
    };

    const toggleFilter = (label: string) =>
        setFilters(prev => prev.includes(label) ? prev.filter(l => l !== label) : [...prev, label]);

    /* ------------------------------------------------------------ derived */

    const totalCount = useMemo(() => accounts.reduce((sum, a) => sum + a.total, 0), [accounts]);

    const grouped = useMemo(() => {
        const out: { day: string; items: Message[] }[] = [];
        messages.forEach(m => {
            const key = dayKey(m.created_at);
            const last = out[out.length - 1];
            if (last && last.day === key) last.items.push(m);
            else out.push({ day: key, items: [m] });
        });
        return out;
    }, [messages]);

    const dayLabel = (day: string) => {
        const today = new Date().toDateString();
        if (day === today) return t('inbox.today');
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        if (day === yesterday.toDateString()) return t('inbox.yesterday');
        return new Date(day).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' });
    };

    const unreadOf = (c: Conversation) => (unreadMarks.has(c.id) ? Math.max(1, c.unread_count) : c.unread_count);

    // Quick filter on top of the server-side account / label / search filters.
    const visible = useMemo(() => conversations.filter(c => {
        if (quick === 'unread') return (unreadMarks.has(c.id) ? 1 : c.unread_count) > 0;
        if (quick === 'active') return c.status === 'open';
        return true;
    }), [conversations, quick, unreadMarks]);

    const currentAccount = accounts.find(a => a.id === account);
    const listTitle = currentAccount ? (currentAccount.name ?? channelName(currentAccount.channel, lang)) : t('inbox.allInboxes');

    // Like the MayaOS inbox, open the newest conversation on arrival — desktop only,
    // where the thread is on screen next to the list.
    const autoOpened = useRef(false);
    useEffect(() => {
        if (autoOpened.current || selected || !conversations.length) return;
        autoOpened.current = true;
        // A notice about one conversation leads straight to it: /inbox?conversation=…
        const wanted = new URLSearchParams(window.location.search).get('conversation');
        const asked = wanted ? conversations.find(c => c.id === wanted) : undefined;
        if (asked) openConversation(asked);
        else if (window.matchMedia('(min-width: 1024px)').matches) openConversation(conversations[0]);
    }, [conversations, selected, openConversation]);

    const replace = (c: Conversation) => {
        setSelected(prev => (prev?.id === c.id ? c : prev));
        setConversations(prev => prev.map(x => (x.id === c.id ? c : x)));
    };
    /** A closed conversation opens again by itself when the customer writes. */
    const setOpenState = (open: boolean) => {
        const c = selected;
        if (!c) return;
        void run('state', () => omni(open ? 'reopen_conversation' : 'close_conversation', { conversation_id: c.id }), open ? tr('Opened again', 'فُتحت من جديد') : tr('Closed', 'أُغلقت'))
            .then(r => r && replace({ ...c, status: open ? 'open' : 'resolved' }));
    };
    const openNew = () => dialogs.open(t('inbox.compose'), <NewMessage
        onPeople={() => { dialogs.close(); setComposeOpen(true); }}
        onDone={id => {
            dialogs.close();
            void loadAccounts();
            void loadConversations();
            void axios.get(`/api/inbox/conversations/${id}/messages`).then(r => openConversation(r.data.conversation));
        }}
    />);

    const markUnread = () => {
        if (!selected) return;
        setUnreadMarks(prev => new Set(prev).add(selected.id));
        setMenuOpen(false);
    };

    // The "New" button floats bottom-right as in the design, but never over the
    // thread's composer (the list header keeps a compose button for those cases).
    const fabClass = !selected
        ? 'flex'
        : insightsOpen
            ? (mobileThreadOpen ? 'hidden 2xl:flex' : 'flex lg:hidden 2xl:flex')
            : (mobileThreadOpen ? 'hidden' : 'flex lg:hidden');

    /* -------------------------------------------------------------- views */

    if (!loading && accounts.length === 0) {
        return (
            <AppLayout>
                <Head title={t('inbox.title')} />
                <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
                    <span className="flex size-14 items-center justify-center rounded-2xl bg-secondary text-primary">
                        <InboxIcon className="size-6" />
                    </span>
                    <h1 className="font-display text-xl font-semibold text-carbon-900">{t('inbox.noChannels.title')}</h1>
                    <p className="max-w-[420px] text-sm text-muted-foreground">{t('inbox.noChannels.body')}</p>
                    <Link href="/integrations" className="mt-2 inline-flex h-10 items-center rounded-lg bg-carbon-900 px-5 text-sm font-semibold text-carbon-0 hover:bg-carbon-800">
                        {t('inbox.noChannels.cta')}
                    </Link>
                    <button type="button" onClick={openNew} className="rounded-lg px-3 py-2 text-sm font-medium text-carbon-700 underline underline-offset-2 hover:text-carbon-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">{tr('Write a message or add somebody by hand', 'اكتب رسالة أو أضف شخصًا يدويًا')}</button>
                </div>
            </AppLayout>
        );
    }

    const ch = selected ? channelName(selected.channel, lang) : null;
    const iconBtn = 'flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50';

    return (
        <AppLayout mainClassName="overflow-hidden p-0 sm:p-6 lg:p-6">
            <Head title={t('inbox.title')} />
            <h1 className="sr-only">{t('inbox.title')}</h1>

            <div className="flex h-full w-full flex-col overflow-hidden">
                <ReadinessBanner />
            <div className="flex min-h-0 w-full flex-1 overflow-hidden">
                {/* Inbox (channel rail + conversation list) — full screen on mobile
                    until a conversation is opened; a fixed dual pane on lg. */}
                <div className={cn('flex min-w-0 flex-1 overflow-hidden lg:flex-none', mobileThreadOpen && 'hidden lg:flex')}>
                    <ChannelRail accounts={accounts} active={account} onSelect={setAccount} />
                    <ConversationList
                        title={listTitle}
                        conversations={visible}
                        loading={loading}
                        selectedId={selected?.id ?? null}
                        unreadOf={unreadOf}
                        showAccount={account === 'all' && accounts.length > 1}
                        onSelect={openConversation}
                        search={search}
                        onSearch={setSearch}
                        filter={quick}
                        onFilter={setQuick}
                        labels={labelSet}
                        labelFilter={filters}
                        onLabelFilter={setFilters}
                        more={more}
                        onMore={setMore}
                        onRefresh={() => { loadAccounts(); loadConversations(); }}
                        onCompose={openNew}
                    />
                </div>

                <div className={cn('flex min-w-0 flex-1 overflow-hidden', !mobileThreadOpen && 'hidden lg:flex')}>
                    {!selected || !ch ? (
                        <div className="flex flex-1 flex-col items-center justify-center gap-2.5 bg-background px-6 text-center">
                            <span className="flex size-16 items-center justify-center rounded-full bg-secondary text-primary">
                                <InboxIcon className="size-7" />
                            </span>
                            <p className="text-base font-semibold">{t('inbox.select.title')}</p>
                            <p className="max-w-[360px] text-sm text-muted-foreground">{t('inbox.select.body')}</p>
                        </div>
                    ) : (
                        <>
                            <div className="flex min-w-0 flex-1 flex-col bg-background">
                                {/* Header */}
                                <header className="flex items-center justify-between gap-4 border-b border-border bg-card px-5 py-3">
                                    <div className="flex min-w-0 items-center gap-3">
                                        <button
                                            type="button"
                                            onClick={() => setMobileThreadOpen(false)}
                                            aria-label={t('inbox.back')}
                                            className="-ms-1 flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 lg:hidden"
                                        >
                                            <ArrowLeft size={18} className="rtl:rotate-180" />
                                        </button>
                                        <AvatarWithChannel c={selected} />
                                        <div className="min-w-0">
                                            <div dir="auto" className="truncate font-medium">{selected.contact_name}</div>
                                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                                <span className="truncate">{ch}</span>
                                                {selected.account_name && (
                                                    <>
                                                        <span className="text-border">·</span>
                                                        <bdi className="truncate">{selected.account_name}</bdi>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex shrink-0 items-center gap-2">
                                        {/* The 24-hour reply window: it decides whether a free-form
                                            reply will be accepted by the platform. */}
                                        <span
                                            title={`${selected.last_inbound_at ? `${t('inbox.lastMessage')} ${agoLabel(selected.last_inbound_at, t)}` : ''}${selected.windowed ? ` — ${selected.window_open ? t('inbox.window.open') : t('inbox.window.closed')}` : ''}`}
                                            className={cn(
                                                'hidden h-9 min-w-[108px] items-center justify-center gap-2 rounded-full px-4 text-sm sm:inline-flex',
                                                selected.window_open ? 'bg-success-bg text-success' : 'bg-muted text-muted-foreground',
                                            )}
                                        >
                                            <span className={cn('size-2 rounded-full', selected.window_open ? 'bg-success' : 'bg-muted-foreground')} />
                                            {selected.window_open ? t('inbox.active') : t('inbox.inactive')}
                                        </span>

                                        <div className="mx-1 hidden h-6 w-px bg-border sm:block" />

                                        <button
                                            type="button"
                                            onClick={() => setOpenState(selected.status !== 'open')}
                                            disabled={busy === 'state'}
                                            aria-label={selected.status === 'open' ? tr('Close the conversation', 'إغلاق المحادثة') : tr('Open it again', 'فتحها من جديد')}
                                            title={selected.status === 'open' ? tr('Close the conversation', 'إغلاق المحادثة') : tr('Open it again', 'فتحها من جديد')}
                                            className="flex size-9 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
                                        >
                                            {selected.status === 'open' ? <CheckCircle2 className="size-4" /> : <RotateCcw className="size-4" />}
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => setInsightsOpen(v => !v)}
                                            aria-pressed={insightsOpen}
                                            aria-label={insightsOpen ? t('inbox.hideInsights') : t('inbox.showInsights')}
                                            title={insightsOpen ? t('inbox.hideInsights') : t('inbox.showInsights')}
                                            className={cn(
                                                'flex size-9 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                                                insightsOpen ? 'bg-secondary text-secondary-foreground hover:bg-secondary/80' : 'text-foreground hover:bg-accent',
                                            )}
                                        >
                                            <Sparkles className="size-4" />
                                        </button>
                                        <div ref={menuRef} className="relative">
                                            <button
                                                type="button"
                                                onClick={() => setMenuOpen(v => !v)}
                                                aria-expanded={menuOpen}
                                                aria-label={t('inbox.more')}
                                                title={t('inbox.more')}
                                                className="flex size-9 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                                            >
                                                <MoreHorizontal className="size-4" />
                                            </button>
                                            {menuOpen && (
                                                <div className="absolute end-0 top-10 z-20 w-52 rounded-xl border border-border bg-card p-1.5 shadow-modal">
                                                    <button
                                                        type="button"
                                                        onClick={markUnread}
                                                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm text-foreground/90 transition-colors hover:bg-accent"
                                                    >
                                                        <MailPlus className="size-4 text-muted-foreground" />
                                                        {t('inbox.markUnread')}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </header>

                                {/* Messages */}
                                <div ref={threadRef} className="scrollbar-custom flex-1 space-y-4 overflow-y-auto px-5 py-6">
                                    {loadingThread ? (
                                        <div className="space-y-4">
                                            <span className="block h-10 w-1/2 animate-pulse rounded-2xl bg-muted" />
                                            <span className="ms-auto block h-10 w-2/5 animate-pulse rounded-2xl bg-muted" />
                                        </div>
                                    ) : grouped.map(group => (
                                        <div key={group.day} className="space-y-4">
                                            <div className="flex justify-center">
                                                <span className="rounded-full border border-border bg-card px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.5px] text-muted-foreground">
                                                    {dayLabel(group.day)}
                                                </span>
                                            </div>
                                            {group.items.map(m => {
                                                const out = m.direction === 'out';
                                                return (
                                                    <div key={m.id} className={cn('flex', out ? 'justify-end' : 'justify-start')}>
                                                        <div className={cn('flex max-w-[70%] flex-col', out ? 'items-end' : 'items-start')}>
                                                            <div className={cn(
                                                                'rounded-2xl px-4 py-2.5 text-sm',
                                                                out ? 'rounded-ee-md bg-carbon-900 text-carbon-0' : 'rounded-es-md border border-border bg-card text-card-foreground',
                                                            )}>
                                                                <EmailHead m={m} />
                                                                {m.attachments?.map((a, i) => (
                                                                    a.url ? <Attachment key={i} url={a.url} kind={a.kind} name={a.name} outbound={out} /> : null
                                                                ))}
                                                                {m.body && <p dir="auto" className="whitespace-pre-wrap break-words">{m.body}</p>}
                                                                <Designed m={m} />
                                                            </div>
                                                            <div className={cn('mt-1 flex items-center gap-1 px-1 text-xs text-muted-foreground', out ? 'justify-end' : 'justify-start')}>
                                                                <span dir="ltr">{timeOf(m.created_at)}</span>
                                                                {m.by_ai && <span>· {t('inbox.byAgent')}</span>}
                                                                {m.source === 'comment' && <span>· {tr('Public comment', 'تعليق عام')}</span>}
                                                                {out && (m.status === 'failed' ? (
                                                                    <span className="flex items-center gap-0.5 font-medium text-error">
                                                                        <AlertCircle className="size-3" />
                                                                        <span dir="auto">{t('inbox.notDelivered') + (m.error ? ` — ${localize(m.error, lang)}` : '')}</span>
                                                                    </span>
                                                                ) : m.status === 'sending' ? (
                                                                    <Clock className="size-3" />
                                                                ) : m.status === 'read' || m.status === 'delivered' ? (
                                                                    <CheckCheck className={cn('size-3.5', m.status === 'read' && 'text-info')} />
                                                                ) : (
                                                                    <Check className="size-3" />
                                                                ))}
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ))}
                                </div>

                                {error && (
                                    <div dir="auto" className="mx-5 mb-2 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs text-error">
                                        {error}
                                    </div>
                                )}

                                {/* 24-hour window lapsed — a free-form reply may be rejected. */}
                                {!selected.window_open && (
                                    <div className="flex items-center gap-2 border-t border-border bg-warning-bg px-5 py-2 text-xs text-foreground/90">
                                        <Clock className="size-3.5 shrink-0 text-blaze-600" />
                                        <span>{t('inbox.window.closed')}</span>
                                    </div>
                                )}

                                {selected.status !== 'open' ? (
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-5 py-4 text-sm">
                                        <span className="text-muted-foreground">{tr('This conversation is closed. It opens again when the customer writes.', 'هذه المحادثة مغلقة، وتُفتح من جديد عندما يكتب العميل.')}</span>
                                        <button type="button" disabled={busy === 'state'} onClick={() => setOpenState(true)} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50">{tr('Open it again', 'فتحها من جديد')}</button>
                                    </div>
                                ) : <>
                                <AgentBar key={`agent-${selected.id}`} c={selected} onChange={part => changeSelected(selected.id, part)} onUse={text => fillReply(selected.id, text)} />

                                {/* Composer */}
                                <div className="border-t border-border bg-card p-4">
                                    <SuggestButton key={selected.id} c={selected} onUse={text => fillReply(selected.id, text)} />

                                    <div className="relative rounded-xl border border-border bg-background">
                                        {/* emoji picker — floats above the composer */}
                                        {emojiOpen && (
                                            <>
                                                <div className="fixed inset-0 z-10" onClick={() => setEmojiOpen(false)} />
                                                <div className="absolute bottom-full start-0 z-20 mb-2 overflow-hidden rounded-xl shadow-modal">
                                                    <Suspense fallback={
                                                        <div className="flex h-[380px] w-[320px] animate-pulse items-center justify-center rounded-xl border border-border bg-card text-xs text-muted-foreground">…</div>
                                                    }>
                                                        <EmojiPicker
                                                            emojiStyle={'native' as never}
                                                            lazyLoadEmojis
                                                            width={320}
                                                            height={380}
                                                            previewConfig={{ showPreview: false }}
                                                            onEmojiClick={(e: { emoji: string }) => {
                                                                setDraft(prev => prev + e.emoji);
                                                                setEmojiOpen(false);
                                                            }}
                                                        />
                                                    </Suspense>
                                                </div>
                                            </>
                                        )}

                                        {recording ? (
                                            <div className="m-3 flex h-[46px] items-center gap-2 rounded-lg border border-success-border bg-success-bg px-3">
                                                <span className="size-2 shrink-0 animate-pulse rounded-full bg-success" />
                                                <span dir="ltr" className="min-w-[34px] shrink-0 text-xs tabular-nums text-success">
                                                    {Math.floor(recordSecs / 60)}:{String(recordSecs % 60).padStart(2, '0')}
                                                </span>
                                                <canvas ref={waveRef} width={480} height={36} className="h-9 min-w-0 flex-1" />
                                                <button type="button" onClick={() => stopRecording(true)} title={t('common.cancel')} aria-label={t('common.cancel')} className="shrink-0 text-muted-foreground hover:text-foreground">
                                                    <X className="size-4" />
                                                </button>
                                                <button type="button" onClick={() => stopRecording(false)} title={t('inbox.stopRecord')} aria-label={t('inbox.stopRecord')} className="flex size-6 shrink-0 items-center justify-center rounded-md bg-success text-white">
                                                    <span className="size-2 rounded-[2px] bg-white" />
                                                </button>
                                            </div>
                                        ) : (
                                            <textarea
                                                ref={replyRef}
                                                dir="auto"
                                                rows={2}
                                                value={draft}
                                                onChange={e => onDraftChange(e.target.value)}
                                                onBlur={() => signalTyping(false)}
                                                onKeyDown={e => {
                                                    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
                                                }}
                                                placeholder={t('inbox.replyTo').replace(':name', selected.contact_name).replace(':channel', ch)}
                                                aria-label={t('inbox.replyTo').replace(':name', selected.contact_name).replace(':channel', ch)}
                                                className="block max-h-40 min-h-[64px] w-full resize-none border-0 bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground md:text-sm"
                                            />
                                        )}

                                        {(staged.length > 0 || uploading) && (
                                            <div className="flex flex-wrap gap-1.5 px-3 pb-2">
                                                {staged.map((a, i) => (
                                                    <span key={i} className="flex items-center gap-1.5 rounded-lg border border-border bg-muted px-2 py-1 text-xs">
                                                        {a.kind === 'image' ? (
                                                            <img src={a.url} alt="" className="size-6 rounded object-cover" />
                                                        ) : a.kind === 'audio' ? (
                                                            <Mic className="size-3.5 text-muted-foreground" />
                                                        ) : a.kind === 'video' ? (
                                                            <Video className="size-3.5 text-muted-foreground" />
                                                        ) : (
                                                            <FileText className="size-3.5 text-muted-foreground" />
                                                        )}
                                                        <span className="max-w-[140px] truncate">{a.name}</span>
                                                        <button
                                                            type="button"
                                                            aria-label={t('inbox.removeAttachment')}
                                                            title={t('inbox.removeAttachment')}
                                                            onClick={() => setStaged(prev => prev.filter((_, k) => k !== i))}
                                                            className="text-muted-foreground hover:text-foreground"
                                                        >
                                                            <X className="size-3.5" />
                                                        </button>
                                                    </span>
                                                ))}
                                                {uploading && (
                                                    <span className="flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2 py-1 text-xs text-muted-foreground">
                                                        <Loader2 className="size-3.5 animate-spin" /> …
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        <input
                                            ref={fileRef}
                                            type="file"
                                            className="hidden"
                                            onChange={e => { const f = e.target.files?.[0]; if (f) attach(f); }}
                                        />
                                        <div className="flex items-center justify-between gap-2 px-3 pb-2.5">
                                            <div className="flex items-center gap-1">
                                                <button
                                                    type="button"
                                                    onClick={() => fileRef.current?.click()}
                                                    disabled={uploading || recording}
                                                    aria-label={t('inbox.attach')}
                                                    title={t('inbox.attach')}
                                                    className={iconBtn}
                                                >
                                                    {uploading ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setEmojiOpen(o => !o)}
                                                    disabled={recording}
                                                    aria-label={t('inbox.emoji')}
                                                    aria-expanded={emojiOpen}
                                                    title={t('inbox.emoji')}
                                                    className={cn(iconBtn, emojiOpen && 'bg-accent text-foreground')}
                                                >
                                                    <Smile className="size-4" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={startRecording}
                                                    disabled={uploading || recording}
                                                    aria-label={t('inbox.record')}
                                                    title={t('inbox.record')}
                                                    className={iconBtn}
                                                >
                                                    <Mic className="size-4" />
                                                </button>
                                                {selected.channel === 'whatsapp' && (
                                                    <button type="button" onClick={openTemplates} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                                                        <FileText className="size-4" />
                                                        {t('inbox.templates')}
                                                    </button>
                                                )}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => send()}
                                                disabled={uploading || recording || (!draft.trim() && staged.length === 0)}
                                                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-carbon-900 px-3 text-sm font-medium text-carbon-0 transition-colors hover:bg-carbon-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50"
                                            >
                                                {t('inbox.send')}
                                                <Send className="size-3.5 rtl:-scale-x-100" />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                </>}
                            </div>

                            {insightsOpen && (
                                <>
                                    <div className="fixed inset-0 z-30 bg-black/20 2xl:hidden" onClick={() => setInsightsOpen(false)} />
                                    <InsightsPanel
                                        c={selected}
                                        ai={<AiInsights
                                            key={selected.id}
                                            c={selected}
                                            lastMessageId={messages.at(-1)?.id ?? null}
                                            onChange={part => changeSelected(selected.id, part)}
                                            onUse={text => { fillReply(selected.id, text); if (window.innerWidth < 1536) setInsightsOpen(false); }}
                                            onLabel={toggleLabel}
                                        />}
                                        labels={labelSet}
                                        onToggleLabel={toggleLabel}
                                        onChange={replace}
                                        onClose={() => setInsightsOpen(false)}
                                    />
                                </>
                            )}
                        </>
                    )}
                </div>
            </div>
            </div>

            {/* "New" — any kind of new message */}
            <button
                type="button"
                onClick={openNew}
                className={cn(
                    'fixed bottom-6 end-6 z-40 items-center gap-2 rounded-full bg-carbon-900 px-5 py-3 text-sm font-semibold text-carbon-0 shadow-modal transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                    fabClass,
                )}
            >
                <Plus className="size-4" /> {t('inbox.new')}
            </button>

            {composeOpen && (
                <ComposeModal
                    conversations={conversations}
                    onClose={() => setComposeOpen(false)}
                    onSent={() => { setComposeOpen(false); loadConversations(); }}
                />
            )}
        </AppLayout>
    );
}

/* --------------------------------------------------------- compose popup */

function ComposeModal({ conversations, onClose, onSent }: {
    conversations: Conversation[];
    onClose: () => void;
    onSent: () => void;
}) {
    const { t, tr, lang } = useWords();
    const [query, setQuery]     = useState('');
    const [picked, setPicked]   = useState<string[]>([]);
    const [body, setBody]       = useState('');
    const [sending, setSending] = useState(false);
    const [result, setResult]   = useState<string | null>(null);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return conversations;
        return conversations.filter(c =>
            c.contact_name.toLowerCase().includes(q) || (c.contact_id ?? '').toLowerCase().includes(q));
    }, [conversations, query]);

    const toggle = (id: string) =>
        setPicked(prev => prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    const submit = async () => {
        if (!picked.length || !body.trim()) return;
        setSending(true);
        setResult(null);
        try {
            const res = await axios.post('/api/inbox/compose', {
                conversation_ids: picked,
                body: body.trim(),
            });
            const results: { status: string; error: string | null }[] = res.data.results ?? [];
            const lost = results.filter(r => r.status === 'failed');
            const failed = lost.length;
            if (failed === 0) { onSent(); return; }
            const why = lost.find(r => r.error)?.error;
            setResult(`${tr(`${results.length - failed} of ${results.length} sent.`, `أُرسل ${results.length - failed} من ${results.length}.`)}${why ? ` ${localize(why, lang)}` : ''}`);
        } catch {
            setResult(t('inbox.sendFailed'));
        } finally {
            setSending(false);
        }
    };

    const field = 'w-full rounded-lg border border-carbon-200 bg-card px-3 py-2.5 text-sm text-carbon-900 outline-none placeholder:text-carbon-400 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30';

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-6" onClick={onClose}>
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('inbox.compose.title')}
                className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl border border-carbon-200 bg-card p-5 shadow-modal"
                onClick={e => e.stopPropagation()}
            >
                <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-carbon-900">{t('inbox.compose.title')}</h2>
                    <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded-lg p-1 text-carbon-400 hover:bg-carbon-100">
                        <X className="size-4" />
                    </button>
                </div>

                <div className="scrollbar-custom flex min-h-0 flex-col gap-2.5 overflow-y-auto">
                    <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('inbox.compose.search')} className={field} />

                    <div className="scrollbar-custom max-h-[220px] overflow-y-auto rounded-lg border border-carbon-200">
                        {filtered.length === 0 ? (
                            <p className="p-3.5 text-xs text-carbon-500">{t('inbox.compose.empty')}</p>
                        ) : filtered.map(c => (
                            <label
                                key={c.id}
                                className={cn(
                                    'flex cursor-pointer items-center gap-2.5 border-b border-carbon-200 px-3 py-2 transition-colors last:border-b-0',
                                    picked.includes(c.id) ? 'bg-secondary' : 'hover:bg-carbon-50',
                                )}
                            >
                                <input
                                    type="checkbox"
                                    checked={picked.includes(c.id)}
                                    onChange={() => toggle(c.id)}
                                    className="size-[15px] accent-pulse-500"
                                />
                                <ContactAvatar name={c.contact_name} avatar={c.contact_avatar} className="size-8 text-sm" />
                                <span dir="auto" className="min-w-0 flex-1 truncate text-start text-sm text-carbon-900">{c.contact_name}</span>
                                <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                                    {channelName(c.channel, lang)}
                                </span>
                            </label>
                        ))}
                    </div>

                    {picked.length > 0 && (
                        <p className="text-xs text-carbon-500">{t('inbox.compose.recipients')}: {picked.length}</p>
                    )}

                    <textarea
                        dir="auto"
                        rows={4}
                        value={body}
                        onChange={e => setBody(e.target.value)}
                        placeholder={t('inbox.compose.message')}
                        className={cn(field, 'resize-none')}
                    />

                    {result && <p className="text-xs text-error">{result}</p>}
                </div>

                <div className="mt-3 flex justify-end gap-2">
                    <button type="button" onClick={onClose} className="rounded-lg border border-carbon-200 bg-card px-4 py-2.5 text-sm text-carbon-600 hover:bg-carbon-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
                        {t('common.cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={submit}
                        disabled={sending || !picked.length || !body.trim()}
                        className="flex items-center gap-1.5 rounded-lg bg-carbon-900 px-5 py-2.5 text-sm font-semibold text-carbon-0 hover:bg-carbon-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-40"
                    >
                        {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4 rtl:-scale-x-100" />} {t('inbox.compose.send')}
                    </button>
                </div>
            </div>
        </div>
    );
}
