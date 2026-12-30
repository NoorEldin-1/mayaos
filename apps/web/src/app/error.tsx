'use client';

import Lost from '@components/Layout/Lost';
import { useWords } from '@/modules/kit';

/** A page that broke while it was drawn. What went wrong stays in the console; people get a way on. */
export default function Broken({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    const { tr } = useWords();
    return (
        <Lost code={['Something went wrong', 'حدث خطأ ما']} title={['This page could not be shown', 'تعذر عرض هذه الصفحة']} text={['Your work is saved. Try again, and tell us if it happens once more.', 'عملك محفوظ. حاول مرة أخرى، وأخبرنا إذا تكرر ذلك.']}>
            <button type="button" onClick={reset} className="flex min-h-12 w-full items-center justify-center rounded-xl border border-carbon-200 bg-card px-4 text-body-sm font-semibold text-carbon-900 transition-colors hover:border-carbon-400">{tr('Try again', 'إعادة المحاولة')}</button>
            {error.digest && <p className="text-xs text-carbon-500">{tr('Reference', 'المرجع')}: <code dir="ltr">{error.digest}</code></p>}
        </Lost>
    );
}
