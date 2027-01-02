import { createPortal } from 'react-dom';
import { Link } from '@/lib/inertia';
import { CheckCircle2, X, XCircle } from 'lucide-react';
import { useToastStore } from '@stores/useToastStore';

export default function Toast() {
    const { toasts, dismiss } = useToastStore();

    if (toasts.length === 0) return null;

    return createPortal(
        // At the top, because the buttons of forms and windows stand at the bottom.
        <div className="fixed top-4 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
            {toasts.map((t) => {
                // A toast with a link splits its message around the {link} placeholder,
                // so the anchor sits inline in the sentence.
                const [before, after] = t.link ? t.message.split('{link}') : [t.message, ''];

                return (
                    <div
                        key={t.id}
                        role={t.type === 'error' ? 'alert' : 'status'}
                        className="flex max-w-md items-start gap-2.5 rounded-xl border border-carbon-300 bg-card py-2.5 pe-2 ps-4 text-sm font-medium text-carbon-900 shadow-modal animate-in fade-in-0 slide-in-from-top-2"
                    >
                        {t.type === 'success'
                            ? <CheckCircle2 size={16} className="mt-[2px] shrink-0 text-success" />
                            : <XCircle size={16} className="mt-[2px] shrink-0 text-error" />}
                        <span dir="auto" className="break-words leading-relaxed [overflow-wrap:anywhere]">
                            {before}
                            {t.link && (
                                <Link href={t.link.href} className="font-semibold text-brand underline underline-offset-2 hover:opacity-80">
                                    {t.link.label}
                                </Link>
                            )}
                            {after}
                        </span>

                        <button
                            type="button"
                            aria-label="Dismiss"
                            onClick={() => dismiss(t.id)}
                            className="-mt-[1px] ms-1 shrink-0 rounded-md p-1 text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900"
                        >
                            <X size={15} />
                        </button>
                    </div>
                );
            })}
        </div>,
        document.body,
    );
}
