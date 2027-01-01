'use client';

import { FileText, UploadCloud, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';

const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Files dropped on it or chosen, listed with their size until they are sent. */
export function FileDrop({ onFiles, accept, multiple, required, className, 'aria-label': label }: { onFiles: (files: File[]) => void; accept?: string; multiple?: boolean; required?: boolean; className?: string; 'aria-label': string }) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const input = useRef<HTMLInputElement>(null);
    const [files, setFiles] = useState<File[]>([]);
    const [over, setOver] = useState(false);
    const put = (next: File[]) => { setFiles(next); onFiles(next); };
    const take = (list: FileList | null) => { const got = [...(list ?? [])]; if (got.length) put(multiple ? [...files, ...got] : got.slice(0, 1)); };
    const drop = (at: number) => {
        const next = files.filter((_, i) => i !== at);
        // The form reads the field itself, so what was taken away leaves it too.
        const kept = new DataTransfer();
        next.forEach((f) => kept.items.add(f));
        if (input.current) input.current.files = kept.files;
        put(next);
    };
    return (
        <div data-control className={cn('space-y-2', className)}>
            <div
                onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); if (input.current && !multiple) input.current.files = e.dataTransfer.files; take(e.dataTransfer.files); }}
                className={cn('relative flex flex-wrap items-center gap-3 rounded-xl border border-dashed px-4 py-4', over ? 'border-blaze-400 bg-warning-bg' : 'border-carbon-300 bg-carbon-50')}
            >
                <UploadCloud size={20} aria-hidden className="shrink-0 text-carbon-500" />
                <p className="min-w-0 flex-1 basis-32 text-body-sm text-carbon-600">{tr('Drop it here, or choose it.', 'اسحبه إلى هنا أو اختره.')}</p>
                <button type="button" onClick={() => input.current?.click()} className="h-9 shrink-0 rounded-lg border border-carbon-200 bg-card px-3 text-xs font-semibold text-carbon-900 hover:bg-carbon-100">{multiple ? tr('Choose from the device', 'اختيار من الجهاز') : files.length ? tr('Choose another', 'اختيار غيره') : tr('Choose from the device', 'اختيار من الجهاز')}</button>
                {/* The one way a browser opens a file. */}
                <input ref={input} type="file" accept={accept} multiple={multiple} required={required && !files.length} aria-label={label} tabIndex={-1} onChange={(e) => take(e.target.files)} className="pointer-events-none absolute inset-0 size-full opacity-0" />
            </div>
            {files.length > 0 && (
                <ul className="space-y-1.5">
                    {files.map((f, i) => (
                        <li key={`${f.name}-${i}`} className="flex items-center gap-2.5 rounded-lg border border-carbon-200 bg-card px-3 py-2 text-body-sm">
                            <FileText size={15} aria-hidden className="shrink-0 text-carbon-500" />
                            <span dir="auto" className="min-w-0 flex-1 truncate">{f.name}</span>
                            <span dir="ltr" className="shrink-0 text-xs tabular-nums text-carbon-500">{size(f.size)}</span>
                            <button type="button" aria-label={`${tr('Take away', 'إزالة')} ${f.name}`} onClick={() => drop(i)} className="grid size-7 shrink-0 place-items-center rounded-md text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900"><X size={14} /></button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
