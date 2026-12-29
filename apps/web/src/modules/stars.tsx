'use client';

import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWords } from './kit';

export function Stars({ value, onChange }: { value: number | ''; onChange: (n: number) => void }) {
    const { tr } = useWords();
    return (
        <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-pressed={value === n} aria-label={tr(`${n} of 5`, `${n} من 5`)} onClick={() => onChange(n)} className="flex size-12 items-center justify-center rounded-lg hover:bg-carbon-50"><Star size={30} className={cn(n <= Number(value) ? 'fill-carbon-900 text-carbon-900' : 'text-carbon-300')} /></button>)}
        </div>
    );
}
