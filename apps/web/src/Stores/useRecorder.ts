import axios from 'axios';
import { create } from 'zustand';

/**
 * Records a meeting or a voice note, only its sound. It lives outside the pages, so it goes on while somebody works elsewhere;
 * the small bar of RecordingPill is all they see of it.
 */
export type RecordingMode = 'screen' | 'mic';
type Status = 'idle' | 'asking' | 'recording' | 'saving' | 'saved' | 'failed';
export type RecordingError = 'denied' | 'unsupported' | 'silent' | 'empty' | 'forbidden' | 'large' | 'format' | 'offline' | 'upload';

interface State {
    status: Status;
    mode: RecordingMode;
    seconds: number;
    title: string;
    error: RecordingError | null;
    /** What was recorded is still here, and can be sent again. */
    kept: boolean;
}
const IDLE: State = { status: 'idle', mode: 'screen', seconds: 0, title: '', error: null, kept: false };
export const useRecorder = create<State>(() => IDLE);
const set = useRecorder.setState;

/** Seconds: five minutes for a note, three hours for a meeting. */
export const LONGEST: Record<RecordingMode, number> = { mic: 300, screen: 10_800 };
/** Below the limit of the server, so that nothing recorded is refused for its size. */
const MOST_BYTES = 480 * 1024 * 1024;
/** Clear enough for speech; three hours stay near 40 MB. */
const BITS = 32_000;
/** Told to the page of the meetings, with the id of the new one. */
export const SAVED_EVENT = 'maya:meeting-saved';

let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let streams: MediaStream[] = [];
let mixer: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let farewell: ReturnType<typeof setTimeout> | undefined;
let blob: Blob | null = null;
let cancelled = false;

export const canShareScreen = (): boolean => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia) && typeof MediaRecorder !== 'undefined';

const leaving = (e: BeforeUnloadEvent) => e.preventDefault();

function release(): void {
    clearInterval(timer);
    streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    streams = [];
    void mixer?.close().catch(() => undefined);
    mixer = null;
}

function fail(error: RecordingError): void {
    release();
    if (!blob) window.removeEventListener('beforeunload', leaving);
    set({ status: 'failed', error, kept: Boolean(blob) });
}

/** The sound of the shared window and of the microphone together. The picture is only there because the browser asks for it. */
async function sound(mode: RecordingMode): Promise<MediaStream> {
    if (mode === 'mic') {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        streams.push(mic);
        return mic;
    }
    const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    streams.push(display);
    for (const track of display.getVideoTracks()) {
        track.enabled = false;
        track.onended = () => stopRecording();
    }
    // Without the microphone the others are still heard.
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
    if (mic) streams.push(mic);
    mixer = new AudioContext();
    const mixed = mixer.createMediaStreamDestination();
    for (const source of [display.getAudioTracks().length ? new MediaStream(display.getAudioTracks()) : null, mic]) if (source) mixer.createMediaStreamSource(source).connect(mixed);
    return display.getAudioTracks().length || mic ? mixed.stream : new MediaStream();
}

export async function startRecording(mode: RecordingMode): Promise<void> {
    if (['asking', 'recording', 'saving'].includes(useRecorder.getState().status)) return;
    clearTimeout(farewell);
    blob = null;
    chunks = [];
    cancelled = false;
    set({ ...IDLE, status: 'asking', mode });
    let stream: MediaStream;
    try {
        stream = await sound(mode);
    } catch (e) {
        return fail((e as Error)?.name === 'NotAllowedError' ? 'denied' : 'unsupported');
    }
    if (cancelled) return release();
    if (!stream.getAudioTracks().length) return fail('silent');
    try {
        const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t));
        recorder = new MediaRecorder(stream, { audioBitsPerSecond: BITS, ...(mimeType ? { mimeType } : {}) });
    } catch {
        return fail('unsupported');
    }
    let bytes = 0;
    recorder.ondataavailable = ({ data }) => {
        if (!data.size) return;
        chunks.push(data);
        bytes += data.size;
        if (bytes >= MOST_BYTES) stopRecording();
    };
    recorder.onstop = () => {
        release();
        if (cancelled) return;
        blob = new Blob(chunks, { type: recorder?.mimeType || 'audio/webm' });
        chunks = [];
        if (blob.size) void sendRecording();
        else {
            blob = null;
            fail('empty');
        }
    };
    recorder.start(1000);
    window.addEventListener('beforeunload', leaving);
    // By the clock: a page in the background counts slowly.
    const began = Date.now();
    timer = setInterval(() => {
        const seconds = Math.floor((Date.now() - began) / 1000);
        set({ seconds });
        if (seconds >= LONGEST[mode]) stopRecording();
    }, 500);
    set({ status: 'recording' });
}

/** Ends it and sends it. */
export function stopRecording(): void {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
}

/** Ends it, or closes the bar, and keeps nothing. */
export function dropRecording(): void {
    cancelled = true;
    clearTimeout(farewell);
    stopRecording();
    release();
    chunks = [];
    blob = null;
    window.removeEventListener('beforeunload', leaving);
    set(IDLE);
}

export async function sendRecording(): Promise<void> {
    if (!blob) return;
    const { mode, title } = useRecorder.getState();
    set({ status: 'saving', error: null });
    const form = new FormData();
    form.append('source', mode === 'mic' ? 'mic' : 'recorded');
    if (title.trim()) form.append('title', title.trim());
    form.append('audio', blob, `recording.${blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm'}`);
    try {
        const { data } = await axios.post<{ meeting: string }>('/api/operations/meetings/record', form);
        blob = null;
        window.removeEventListener('beforeunload', leaving);
        set({ status: 'saved', kept: false });
        window.dispatchEvent(new CustomEvent(SAVED_EVENT, { detail: data.meeting }));
        farewell = setTimeout(() => set(IDLE), 4500);
    } catch (e) {
        const status = axios.isAxiosError(e) ? e.response?.status : 0;
        fail(status === 403 ? 'forbidden' : status === 413 ? 'large' : status === 422 ? 'format' : status ? 'upload' : 'offline');
    }
}
