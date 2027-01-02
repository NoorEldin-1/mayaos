import { askFirst } from '@components/UI/Ask';
import { useState, useCallback, useRef, useEffect } from 'react';
import axios from 'axios';
import { Copy, FileText, ImagePlus, Link2, Loader2, Trash2, UploadCloud, Video } from 'lucide-react';
import PageHeader from '@components/UI/PageHeader';
import { useToastStore } from '@stores/useToastStore';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';

interface MediaItem {
    id: string;
    name: string;
    ext: string;
    size: number;
    url: string;
    created_at: string;
}

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
const VIDEO_EXTS = ['mp4', 'mov', 'm4v', 'webm', 'avi'];

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
}

export default function MediaLibrary() {
    const { t } = useTranslation();
    const showToast = useToastStore((s) => s.show);
    const [items, setItems]         = useState<MediaItem[]>([]);
    const [loading, setLoading]     = useState(false);
    const [uploading, setUploading] = useState(false);
    const [urlInput, setUrlInput]   = useState('');
    const [dragging, setDragging]   = useState(false);
    const [page, setPage]           = useState(1);
    const [lastPage, setLastPage]   = useState(1);
    const fileRef                   = useRef<HTMLInputElement>(null);

    const load = useCallback(async (p = 1) => {
        setLoading(true);
        try {
            const res = await axios.get(`/api/media?page=${p}`);
            if (p === 1) {
                setItems(res.data.data);
            } else {
                setItems(prev => [...prev, ...res.data.data]);
            }
            setLastPage(res.data.last_page);
            setPage(p);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load(1);
    }, [load]);

    const uploadFile = async (file: File) => {
        setUploading(true);
        try {
            const form = new FormData();
            form.append('file', file);
            // Let axios auto-set Content-Type with the multipart boundary
            const res = await axios.post('/api/media/upload', form);
            setItems(prev => [res.data, ...prev]);
        } catch (e: any) {
            showToast(e.response?.data?.message ?? t('media.uploadFailed'), 'error');
        } finally {
            setUploading(false);
        }
    };

    const uploadUrl = async () => {
        if (!urlInput.trim()) return;
        setUploading(true);
        try {
            const res = await axios.post('/api/media/upload-url', { url: urlInput.trim() });
            setItems(prev => [res.data, ...prev]);
            setUrlInput('');
        } catch (e: any) {
            showToast(e.response?.data?.message ?? t('media.urlFailed'), 'error');
        } finally {
            setUploading(false);
        }
    };

    const deleteItem = async (id: string) => {
        if (!(await askFirst({ title: t('media.delete'), text: t('media.deleteConfirm'), action: t('media.delete') }))) return;
        await axios.delete(`/api/media/${id}`);
        setItems(prev => prev.filter(i => i.id !== id));
    };

    const copyUrl = (url: string) => {
        navigator.clipboard.writeText(url).then(() => showToast(t('media.copied'), 'success')).catch(() => {});
    };

    const onDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        setDragging(false);
        const files = Array.from(e.dataTransfer.files);
        files.forEach(uploadFile);
    }, []);

    return (
        <div>
            <PageHeader
                eyebrow={t('page.eyebrow.content')}
                title={t('media.title')}
                subtitle={t('media.sub')}
                actions={
                    <button
                        onClick={() => fileRef.current?.click()}
                        disabled={uploading}
                        className="inline-flex h-10 items-center gap-2 rounded-lg bg-carbon-900 px-4 text-sm font-semibold text-carbon-0 transition-colors hover:bg-carbon-800 disabled:opacity-50"
                    >
                        {uploading ? <Loader2 size={15} className="animate-spin" /> : <ImagePlus size={15} />}
                        {uploading ? t('media.uploading') : t('media.upload')}
                    </button>
                }
            />
            <input
                ref={fileRef}
                type="file"
                multiple
                accept="image/*,video/*,.pdf"
                className="hidden"
                onChange={e => Array.from(e.target.files ?? []).forEach(uploadFile)}
            />

            <div className="mb-6 grid gap-4 lg:grid-cols-[1fr_1fr]">
                {/* Drop zone */}
                <div
                    onDragOver={e => { e.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    onClick={() => fileRef.current?.click()}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
                    className={cn(
                        'flex cursor-pointer items-center gap-4 rounded-2xl border-2 border-dashed p-5 transition-colors',
                        dragging ? 'border-pulse-500 bg-pulse-50/60 dark:bg-pulse-500/10' : 'border-carbon-200 bg-card hover:border-carbon-300',
                    )}
                >
                    <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-pulse-600 text-white shadow-card">
                        <UploadCloud size={20} />
                    </span>
                    <div>
                        <p className="text-sm font-semibold text-carbon-900">{t('media.drop')}</p>
                        <p className="mt-0.5 text-xs text-carbon-500">{t('media.dropHint')}</p>
                    </div>
                </div>

                {/* URL upload */}
                <div className="flex items-center gap-2 rounded-2xl border border-carbon-200 bg-card p-3">
                    <div className="relative flex-1">
                        <Link2 size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" />
                        <input
                            value={urlInput}
                            onChange={e => setUrlInput(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && uploadUrl()}
                            placeholder={t('media.urlPh')} aria-label={t('media.urlPh')}
                            dir="auto"
                            className="h-10 w-full rounded-lg border border-carbon-200 bg-card pe-3 ps-9 text-sm text-carbon-900 outline-none placeholder:text-carbon-400 focus:border-carbon-300 focus:ring-2 focus:ring-pulse-500/15"
                        />
                    </div>
                    <button
                        onClick={uploadUrl}
                        disabled={uploading || !urlInput.trim()}
                        className="h-10 rounded-lg border border-carbon-200 bg-card px-4 text-sm font-semibold text-carbon-900 transition-colors hover:bg-carbon-50 disabled:opacity-50"
                    >
                        {t('media.import')}
                    </button>
                </div>
            </div>

            {/* Grid */}
            {loading && items.length === 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    {Array.from({ length: 6 }).map((_, i) => (
                        <div key={i} className="aspect-[4/5] animate-pulse rounded-xl bg-carbon-100" />
                    ))}
                </div>
            ) : items.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-carbon-200 bg-card py-16 text-center">
                    <span className="grid size-12 place-items-center rounded-2xl bg-carbon-100 text-carbon-400"><ImagePlus size={20} /></span>
                    <p className="text-sm text-carbon-500">{t('media.empty')}</p>
                </div>
            ) : (
                <>
                    <div className="columns-2 gap-3 sm:columns-3 xl:columns-4 2xl:columns-5">
                        {items.map(item => (
                            <MediaCard key={item.id} item={item} onDelete={deleteItem} onCopy={copyUrl} />
                        ))}
                    </div>

                    {page < lastPage && (
                        <div className="mt-6 flex justify-center">
                            <button
                                onClick={() => load(page + 1)}
                                disabled={loading}
                                className="inline-flex h-10 items-center gap-2 rounded-lg border border-carbon-200 bg-card px-5 text-sm font-medium text-carbon-900 transition-colors hover:bg-carbon-50 disabled:opacity-50"
                            >
                                {loading && <Loader2 size={14} className="animate-spin" />}
                                {loading ? t('media.loading') : t('media.loadMore')}
                            </button>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

function MediaCard({ item, onDelete, onCopy }: { item: MediaItem; onDelete: (id: string) => void; onCopy: (url: string) => void }) {
    const { t } = useTranslation();
    const ext = item.ext?.toLowerCase() ?? '';
    const isImage = IMAGE_EXTS.includes(ext);
    const isVideo = VIDEO_EXTS.includes(ext);

    return (
        <div className="group relative mb-3 break-inside-avoid overflow-hidden rounded-2xl border border-carbon-200 bg-card transition-all hover:border-carbon-300 hover:shadow-card">
            {/* Thumbnail */}
            <div className={cn('flex items-center justify-center overflow-hidden bg-carbon-50', isImage ? 'min-h-24' : 'aspect-square')}>
                {isImage ? (
                    <img src={item.url} alt={item.name} className="h-auto max-h-[28rem] w-full object-cover" loading="lazy" />
                ) : isVideo ? (
                    <div className="relative h-full w-full">
                        <video src={item.url} className="h-full w-full object-cover" muted preload="metadata" />
                        <span className="absolute bottom-1.5 start-1.5 grid size-6 place-items-center rounded-md bg-carbon-900/70 text-white"><Video size={12} /></span>
                    </div>
                ) : (
                    <div className="flex flex-col items-center gap-1 text-carbon-400">
                        <FileText size={26} />
                        <span className="font-mono text-[10px] uppercase">{item.ext}</span>
                    </div>
                )}
            </div>

            {/* Info */}
            <div className="px-2.5 py-2">
                <p dir="auto" className="truncate text-xs font-medium text-carbon-900" title={item.name}>{item.name}</p>
                <p className="text-[11px] tabular-nums text-carbon-500"><span dir="ltr">{formatBytes(item.size)}</span></p>
            </div>

            {/* Actions */}
            <div className="absolute end-1.5 top-1.5 hidden gap-1 group-focus-within:flex group-hover:flex">
                <button
                    onClick={() => onCopy(item.url)}
                    className="grid size-7 place-items-center rounded-lg bg-carbon-900/70 text-white backdrop-blur hover:bg-carbon-900/85"
                    title={t('media.copyUrl')}
                    aria-label={t('media.copyUrl')}
                >
                    <Copy size={13} />
                </button>
                <button
                    onClick={() => onDelete(item.id)}
                    className="grid size-7 place-items-center rounded-lg bg-blaze-500 text-ink hover:brightness-110"
                    title={t('media.delete')}
                    aria-label={t('media.delete')}
                >
                    <Trash2 size={13} />
                </button>
            </div>
        </div>
    );
}
