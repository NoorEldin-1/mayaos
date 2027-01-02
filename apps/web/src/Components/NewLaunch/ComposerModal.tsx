import { DateInput } from '@components/Controls';
import { useRef, useState, type ReactNode } from 'react';
import PostEditor from './PostEditor';
import TikTokOptions, { emptyTikTokSettings, TikTokSettings } from './TikTokOptions';
import Button from '@components/UI/Button';
import { Integration } from '@/Types';
import { useToastStore } from '@stores/useToastStore';
import { useTranslation } from '@hooks/useTranslation';
import { toHtml, WritePost } from '@/modules/ready';
import axios from 'axios';
import clsx from 'clsx';
import dayjs from 'dayjs';
import { Link } from '@/lib/inertia';
import { AlertTriangle, CalendarClock, Check, ImagePlus, Loader2, Plug, X } from 'lucide-react';
import { formatDate } from '@/i18n/dates';
import relativeTime from 'dayjs/plugin/relativeTime';

dayjs.extend(relativeTime);

interface Props {
    integrations: Integration[];
    selectedDate?: string;
    onClose: () => void;
    onSaved: () => void;
}

interface MediaItem {
    id:   string;
    url:  string;
    name: string;
    ext:  string;
}

const VIDEO_EXTS = ['mp4', 'mov', 'avi', 'm4v'];

// File types X accepts as post media.
const X_MEDIA_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'mp4', 'm4v', 'mov'];

export default function ComposerModal({ integrations, selectedDate, onClose, onSaved }: Props) {
    const [content, setContent]         = useState('');
    // The editor keeps its own text, so a text written by AI starts a new one.
    const [written, setWritten]         = useState({ turn: 0, html: '' });
    const [selectedIntegration, setInt] = useState<string>(integrations[0]?.id ?? '');
    const [publishAt, setPublishAt]     = useState(selectedDate ?? dayjs().add(1, 'hour').format('YYYY-MM-DDTHH:mm'));
    const [schedule, setSchedule]       = useState(!!selectedDate);
    const [media, setMedia]             = useState<MediaItem[]>([]);
    const [uploading, setUploading]     = useState(false);
    const [progress, setProgress]       = useState(0);
    const [loading, setLoading]         = useState(false);
    const [error, setError]             = useState<string | null>(null);
    // TikTok's Content Posting API requires the creator to pick these; the
    // publish button stays disabled until the panel reports a valid selection.
    const [tiktokSettings, setTikTokSettings] = useState<TikTokSettings>(emptyTikTokSettings);
    const [tiktokReady, setTikTokReady]       = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const abortRef     = useRef<AbortController | null>(null);
    const showToast    = useToastStore((s) => s.show);
    const { t, lang }  = useTranslation();

    const selectedInt = integrations.find((i) => i.id === selectedIntegration);
    const maxLength   = selectedInt?.identifier === 'twitter' ? 280 : undefined;
    const isTikTok    = selectedInt?.identifier === 'tiktok';
    const mediaRequired   = selectedInt?.identifier === 'instagram';
    const mediaSuggested  = selectedInt?.identifier === 'pinterest' || selectedInt?.identifier === 'youtube' || selectedInt?.identifier === 'tiktok';

    const handleFiles = async (files: FileList | null) => {
        if (!files || files.length === 0) return;
        setUploading(true);
        setError(null);
        setProgress(0);

        // Allow the in-flight upload to be cancelled mid-transfer.
        const controller = new AbortController();
        abortRef.current = controller;

        const fileArr    = Array.from(files);
        const totalBytes = fileArr.reduce((sum, f) => sum + f.size, 0) || 1;
        const loaded     = new Array(fileArr.length).fill(0);

        try {
            const uploads = await Promise.all(
                fileArr.map(async (file, idx) => {
                    const form = new FormData();
                    form.append('file', file);
                    const res = await axios.post('/api/media/upload', form, {
                        headers: { 'Content-Type': 'multipart/form-data' },
                        signal: controller.signal,
                        onUploadProgress: (evt) => {
                            loaded[idx] = evt.loaded;
                            const sent = loaded.reduce((a, b) => a + b, 0);
                            // Cap at 99% — the server still needs to respond after the bytes land.
                            setProgress(Math.min(99, Math.round((sent / totalBytes) * 100)));
                        },
                    });
                    return res.data as MediaItem;
                }),
            );
            setProgress(100);
            setMedia((prev) => [...prev, ...uploads]);
        } catch (e: unknown) {
            // Cancellation is user-initiated — don't surface it as an error.
            if (!axios.isCancel(e) && axios.isAxiosError(e)) {
                setError(e.response?.data?.message ?? t('composer.uploadFailed'));
            }
        } finally {
            setUploading(false);
            setProgress(0);
            abortRef.current = null;
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const cancelUpload = () => abortRef.current?.abort();

    const removeMedia = (id: string) => setMedia((prev) => prev.filter((m) => m.id !== id));

    const save = async (asDraft: boolean) => {
        setLoading(true);
        setError(null);
        try {
            await axios.post('/api/posts', {
                content,
                integration_id: selectedIntegration,
                state:          asDraft ? 'DRAFT' : 'QUEUE',
                // datetime-local has no timezone — convert to ISO (UTC) using
                // the user's local timezone so the server stores the correct
                // absolute instant regardless of server timezone.
                published_at:   schedule && !asDraft ? dayjs(publishAt).toISOString() : null,
                image:          media.length > 0 ? media.map((m) => ({ id: m.id, url: m.url })) : null,
                settings:       isTikTok ? { tiktok: tiktokSettings } : null,
            });
            showToast(
                t(
                    asDraft
                        ? 'toast.draft.saved'
                        : schedule
                            ? 'toast.post.scheduled'
                            : isTikTok
                                ? 'toast.post.publishedTikTok'
                                : 'toast.post.published',
                ),
                'success',
            );
            onSaved();
            onClose();
        } catch (e: unknown) {
            if (axios.isAxiosError(e)) {
                setError(e.response?.data?.message ?? t('composer.saveFailed'));
            }
        } finally {
            setLoading(false);
        }
    };

    const isVideo = (ext: string) => VIDEO_EXTS.includes(ext.toLowerCase());

    // LinkedIn allows only one video per post and can't mix video with images.
    // Once a video is added, lock further uploads; if images are also present,
    // warn that only the video will be published (the images are dropped).
    const isLinkedIn        = selectedInt?.identifier === 'linkedin';
    const hasVideo          = media.some((m) => isVideo(m.ext));
    const hasImage          = media.some((m) => !isVideo(m.ext));
    const linkedinVideoLock = isLinkedIn && hasVideo;
    const linkedinMixWarn   = isLinkedIn && hasVideo && hasImage;

    // Facebook's API allows at most ONE video per post (attached_media is
    // photos-only — verified live, Graph error #10 on video attach). With a
    // video among 2+ media items the app fans out: images stay together as one
    // album post, every video becomes its own post. Say so before publishing,
    // not after the Page suddenly shows several posts.
    const facebookVideoFanout = selectedInt?.identifier === 'facebook' && hasVideo && media.length >= 2;

    // X allows up to 4 images OR a single video — never mixed — and only these
    // formats (no audio-only files, no AVI). Mirrors TwitterIntegration::MIME_TYPES;
    // the server enforces the same rules, blocking here avoids a failed post.
    const isTwitter         = selectedInt?.identifier === 'twitter';
    const twitterMediaError = !isTwitter ? null
        : media.some((m) => !X_MEDIA_EXTS.includes(m.ext.toLowerCase()))
            ? t('composer.x.formats')
        : hasVideo && media.length > 1 ? t('composer.x.oneVideo')
        : media.length > 4 ? t('composer.x.max4')
        : null;

    const warn = (text: ReactNode) => (
        <p className="flex items-start gap-1.5 text-xs leading-relaxed text-warning">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            <span>{text}</span>
        </p>
    );

    return (
        <div className="space-y-5">
            {/* Integration selector */}
            {integrations.length > 0 && (
                <div>
                    <p className="mb-2 text-caption font-semibold text-carbon-600">{t('composer.publishTo')}</p>
                    <div className="flex flex-wrap gap-2">
                        {integrations.map((i) => {
                            const active = selectedIntegration === i.id;
                            return (
                                <button
                                    key={i.id}
                                    type="button"
                                    onClick={() => setInt(i.id)}
                                    aria-pressed={active}
                                    className={clsx(
                                        'flex items-center gap-2 rounded-full border py-1 pe-3 ps-1 text-xs font-medium transition-colors',
                                        active
                                            ? 'border-pulse-500 bg-pulse-50 text-brand dark:bg-pulse-500/15 dark:text-pulse-300'
                                            : 'border-carbon-200 bg-card text-carbon-600 hover:border-carbon-300'
                                    )}
                                >
                                    {i.profile_picture ? (
                                        <img src={i.profile_picture} className="size-6 rounded-full object-cover" alt="" />
                                    ) : (
                                        <span className="grid size-6 place-items-center rounded-full bg-carbon-100 text-[10px] font-bold uppercase text-carbon-500">
                                            {(i.identifier ?? i.username ?? '?').charAt(0)}
                                        </span>
                                    )}
                                    <span>{i.username}</span>
                                    {i.identifier && <span className="capitalize opacity-70">· {i.identifier}</span>}
                                    {active && <Check size={13} />}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {integrations.length === 0 && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-carbon-300 bg-carbon-50 px-4 py-3">
                    <p className="text-sm text-carbon-600">{t('composer.noChannels')}</p>
                    <Link href="/integrations" className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-brand hover:underline dark:text-pulse-400">
                        <Plug size={13} />
                        {t('composer.connect')}
                    </Link>
                </div>
            )}

            <WritePost platform={selectedInt?.identifier} onWrite={text => { setContent(text); setWritten(w => ({ turn: w.turn + 1, html: toHtml(text) })); }} />

            {/* Editor */}
            <PostEditor
                key={written.turn}
                content={written.html}
                onChange={(_, text) => setContent(text)}
                placeholder={t('composer.placeholder')}
                maxLength={maxLength}
            />

            {/* Media uploader */}
            <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                    <span className="text-caption font-semibold text-carbon-600">
                        {t('composer.media')}
                        {mediaRequired && <span className="ms-1 text-error">*</span>}
                        {mediaSuggested && <span className="ms-1 font-normal text-carbon-400">{t('composer.recommended')}</span>}
                    </span>
                    {uploading ? (
                        <button
                            type="button"
                            onClick={cancelUpload}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-error-border px-3 py-1.5 text-xs font-medium text-error transition-colors hover:bg-error-bg"
                        >
                            <Loader2 size={13} className="animate-spin" />
                            {t('composer.cancelUpload')} ({progress}%)
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={linkedinVideoLock}
                            title={linkedinVideoLock ? t('composer.linkedinOneVideo') : undefined}
                            className={clsx(
                                'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                                linkedinVideoLock
                                    ? 'cursor-not-allowed border-carbon-200 text-carbon-400 opacity-50'
                                    : 'border-carbon-200 bg-card text-carbon-900 hover:border-carbon-300 hover:bg-carbon-50'
                            )}
                        >
                            <ImagePlus size={13} />
                            {t('composer.addMedia')}
                        </button>
                    )}
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/x-msvideo"
                        multiple
                        hidden
                        onChange={(e) => handleFiles(e.target.files)}
                    />
                </div>

                {uploading && (
                    <div className="h-1 overflow-hidden rounded-full bg-carbon-100">
                        <div className="h-full rounded-full bg-pulse-600 transition-[width]" style={{ width: `${progress}%` }} />
                    </div>
                )}

                {media.length > 0 && (
                    <div className="grid grid-cols-4 gap-2">
                        {media.map((m) => (
                            <div key={m.id} className="group relative aspect-square overflow-hidden rounded-xl border border-carbon-200 bg-carbon-50">
                                {isVideo(m.ext) ? (
                                    <video src={m.url} className="h-full w-full object-cover" muted preload="metadata" />
                                ) : (
                                    <img src={m.url} alt={m.name} className="h-full w-full object-cover" />
                                )}
                                <button
                                    type="button"
                                    onClick={() => removeMedia(m.id)}
                                    className="absolute end-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-carbon-900/75 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                                    aria-label={t('composer.remove')}
                                >
                                    <X size={13} />
                                </button>
                            </div>
                        ))}
                    </div>
                )}

                {mediaRequired && media.length === 0 && warn(t('composer.igRequires'))}

                {isTikTok && media.some((m) => isVideo(m.ext)) && media.some((m) => !isVideo(m.ext)) && (
                    <p className="text-xs leading-relaxed text-carbon-500">
                        {t('composer.tiktokSplit.pre')}
                        <span className="font-semibold text-carbon-900"> {t('composer.tiktokSplit.strong')}</span>{t('composer.tiktokSplit.post')}
                    </p>
                )}

                {linkedinMixWarn && warn(t('composer.linkedinMix'))}
                {twitterMediaError && warn(twitterMediaError)}
                {facebookVideoFanout && warn(<>{t('composer.fbFanout')}{hasImage ? t('composer.fbFanoutImages') : ''}.</>)}
            </div>

            {/* TikTok posting options — required by TikTok's Content Posting API */}
            {isTikTok && selectedIntegration && (
                <TikTokOptions
                    integrationId={selectedIntegration}
                    value={tiktokSettings}
                    onChange={setTikTokSettings}
                    onReadyChange={setTikTokReady}
                    hasVideo={hasVideo}
                    videoUrls={media.filter((m) => isVideo(m.ext)).map((m) => m.url)}
                />
            )}

            {/* Schedule toggle */}
            <div className="rounded-xl border border-carbon-200 bg-carbon-50 p-3.5">
                <button
                    type="button"
                    role="switch"
                    aria-checked={schedule}
                    onClick={() => setSchedule((s) => !s)}
                    className="flex w-full items-center justify-between gap-3"
                >
                    <span className="flex items-center gap-2 text-sm font-medium text-carbon-900">
                        <CalendarClock size={16} className="text-carbon-500" />
                        {t('composer.schedule')}
                    </span>
                    <span
                        className={clsx(
                            'relative h-5 w-9 shrink-0 rounded-full transition-colors',
                            schedule ? 'bg-pulse-500' : 'bg-carbon-300'
                        )}
                    >
                        <span className={clsx(
                            'absolute top-0.5 size-4 rounded-full bg-white shadow transition-[inset-inline-start]',
                            schedule ? 'start-[18px]' : 'start-0.5'
                        )} />
                    </span>
                </button>

                {schedule && (
                    <div className="mt-3 space-y-1.5">
                        <DateInput
                            type="datetime-local"
                            value={publishAt}
                            onChange={(e) => setPublishAt(e.target.value)}
                            className="h-10 w-full rounded-lg border border-carbon-200 bg-card px-3 text-sm text-carbon-900 outline-none focus:border-carbon-300 focus:ring-2 focus:ring-pulse-500/15"
                        />
                        {publishAt && (
                            dayjs(publishAt).isBefore(dayjs())
                                ? warn(t('composer.past'))
                                : (
                                    <p className="text-[11px] text-carbon-500">
                                        {t('composer.willPublish')
                                            .replace(':rel', lang === 'ar' ? dayjs(publishAt).locale('ar').fromNow() : dayjs(publishAt).fromNow())
                                            .replace(':date', formatDate(publishAt, lang, 'ddd, MMM D · h:mm A', 'dddd، D MMMM · HH:mm'))}
                                    </p>
                                )
                        )}
                    </div>
                )}
            </div>

            {error && (
                <p className="rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs text-error break-words [overflow-wrap:anywhere]">{error}</p>
            )}

            {/* Actions */}
            <div className="-mx-6 flex justify-end gap-2 border-t border-carbon-100 px-6 pt-4">
                <Button variant="ghost" size="sm" onClick={onClose}>{t('composer.cancel')}</Button>
                <Button variant="secondary" size="sm" loading={loading} onClick={() => save(true)}>
                    {t('composer.saveDraft')}
                </Button>
                <Button
                    variant="brand"
                    size="sm"
                    loading={loading}
                    onClick={() => save(false)}
                    disabled={
                        !selectedIntegration
                        || (!content.trim() && media.length === 0)
                        || (mediaRequired && media.length === 0)
                        || (isTikTok && !tiktokReady)
                        || !!twitterMediaError
                    }
                >
                    {schedule ? t('composer.scheduleBtn') : t('composer.postNow')}
                </Button>
            </div>
        </div>
    );
}
