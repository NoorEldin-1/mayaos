'use client';

import { Check, Loader2, Mic, MonitorUp, RotateCcw, Square, TriangleAlert, X } from 'lucide-react';
import { useTranslation } from '@hooks/useTranslation';
import { dropRecording, LONGEST, RecordingError, sendRecording, stopRecording, useRecorder } from '@stores/useRecorder';

const ERRORS: Record<RecordingError, [en: string, ar: string]> = {
    denied: ['The browser did not allow it. Allow the screen or the microphone, then try again.', 'لم يسمح المتصفح بذلك. اسمح بالشاشة أو الميكروفون ثم حاول مرة أخرى.'],
    unsupported: ['This browser cannot record. Use Chrome or Edge on a computer.', 'هذا المتصفح لا يستطيع التسجيل. استخدم Chrome أو Edge على كمبيوتر.'],
    silent: ['There is no sound to record. Share a tab together with its sound, or allow the microphone.', 'لا يوجد صوت للتسجيل. شارك تبويبًا مع صوته أو اسمح بالميكروفون.'],
    empty: ['Nothing was recorded.', 'لم يُسجل شيء.'],
    forbidden: ['Only managers can record meetings.', 'تسجيل الاجتماعات متاح للمديرين فقط.'],
    large: ['The recording is too large (500 MB at most).', 'التسجيل أكبر من الحد المسموح (500 ميجابايت).'],
    format: ['This recording could not be read. Try again.', 'تعذرت قراءة هذا التسجيل. حاول مرة أخرى.'],
    offline: ['The server could not be reached. The recording is still here.', 'تعذر الوصول إلى الخادم. التسجيل ما زال محفوظًا هنا.'],
    upload: ['The recording was not saved. It is still here, so try again.', 'لم يُحفظ التسجيل. ما زال موجودًا هنا، فحاول مرة أخرى.'],
};
const two = (n: number) => String(n).padStart(2, '0');
export const clock = (s: number): string => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;

/** Stays on every page while something is being recorded. */
export default function RecordingPill() {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const { status, mode, seconds, title, error, kept } = useRecorder();
    if (status === 'idle') return null;
    const Icon = mode === 'mic' ? Mic : MonitorUp;
    const round = 'grid size-9 shrink-0 place-items-center rounded-full text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900';
    return (
        <section aria-label={tr('Recording', 'التسجيل')} className="fixed inset-x-4 bottom-[calc(1rem+var(--ask,0px))] z-[55] mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-carbon-200 bg-card px-4 py-3 shadow-modal sm:inset-x-auto sm:end-6 sm:mx-0 sm:w-[26rem]">
            {status === 'recording' && (
                <>
                    <span className="relative flex size-2.5 shrink-0" aria-hidden><span className="absolute inset-0 animate-ping rounded-full bg-error opacity-60 motion-reduce:hidden" /><span className="size-2.5 rounded-full bg-error" /></span>
                    <div className="min-w-0 flex-1">
                        <div className="field-row border-b border-transparent"><input value={title} maxLength={160} dir="auto" aria-label={tr('Name of the recording', 'اسم التسجيل')} placeholder={mode === 'mic' ? tr('Voice note', 'ملاحظة صوتية') : tr('Name this meeting', 'سمِّ هذا الاجتماع')} onChange={(e) => useRecorder.setState({ title: e.target.value })} className="w-full min-w-0 bg-transparent text-sm font-medium text-carbon-900 outline-none placeholder:text-carbon-400" /></div>
                        <p className="flex items-center gap-1.5 text-xs tabular-nums text-carbon-500"><Icon size={12} aria-hidden /><span dir="ltr">{clock(seconds)} / {clock(LONGEST[mode])}</span></p>
                    </div>
                    <button type="button" onClick={dropRecording} aria-label={tr('Cancel the recording', 'إلغاء التسجيل')} title={tr('Cancel the recording', 'إلغاء التسجيل')} className={round}><X size={17} /></button>
                    <button type="button" onClick={stopRecording} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-carbon-900 px-3 text-xs font-semibold text-carbon-0 hover:bg-carbon-800"><Square size={11} fill="currentColor" aria-hidden />{tr('Stop and save', 'إيقاف وحفظ')}</button>
                </>
            )}
            {(status === 'asking' || status === 'saving') && (
                <p role="status" className="flex items-center gap-3 text-sm text-carbon-700"><Loader2 size={17} className="shrink-0 animate-spin text-carbon-500" />{status === 'saving' ? tr('Saving the recording…', 'جارٍ حفظ التسجيل…') : mode === 'mic' ? tr('Allow the microphone to start.', 'اسمح بالميكروفون للبدء.') : tr('Choose the meeting’s window and share its sound.', 'اختر نافذة الاجتماع وشارك صوتها.')}</p>
            )}
            {status === 'saved' && <p role="status" className="flex items-center gap-3 text-sm text-carbon-700"><Check size={17} className="shrink-0 text-success" />{tr('Saved. The AI is reading it now.', 'تم الحفظ. الذكاء الاصطناعي يقرؤه الآن.')}</p>}
            {status === 'failed' && (
                <>
                    <TriangleAlert size={17} className="shrink-0 text-error" aria-hidden />
                    <p role="alert" className="min-w-0 flex-1 text-pretty text-sm text-carbon-700">{tr(...ERRORS[error ?? 'upload'])}</p>
                    {kept && <button type="button" onClick={() => void sendRecording()} aria-label={tr('Send it again', 'إرسال مرة أخرى')} title={tr('Send it again', 'إرسال مرة أخرى')} className={round}><RotateCcw size={16} /></button>}
                    <button type="button" onClick={dropRecording} aria-label={tr('Close', 'إغلاق')} className={round}><X size={17} /></button>
                </>
            )}
        </section>
    );
}
