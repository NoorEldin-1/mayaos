'use client';

import { Check } from '@components/Controls';
import { Plus, Trash2 } from 'lucide-react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, Row, useWords } from './kit';

/** A list of small steps that can be ticked: parts of a task, or the first days of a new person. */
export function Steps({ value, onChange }: { value: Row[] | ''; onChange: (steps: Row[]) => void }) {
    const { tr } = useWords();
    const steps = value || [];
    const set = (i: number, part: Row) => onChange(steps.map((s, n) => (n === i ? { ...s, ...part } : s)));
    return (
        <div className="space-y-2">
            {steps.map((s, i) => (
                <div key={i} className="flex items-center gap-2">
                    <Check type="checkbox" checked={Boolean(s.done)} onChange={(e) => set(i, { done: e.target.checked })} aria-label={`${tr('Step done', 'تمت الخطوة')} ${i + 1}`} className="shrink-0" />
                    <input required dir="auto" maxLength={255} value={s.title} onChange={(e) => set(i, { title: e.target.value })} aria-label={`${tr('Step', 'الخطوة')} ${i + 1}`} className={cn(inputClass, 'h-10 min-w-0', s.done && 'text-carbon-500 line-through')} />
                    <Button type="button" variant="ghost" className="px-2.5" aria-label={`${tr('Remove step', 'حذف الخطوة')} ${i + 1}`} onClick={() => onChange(steps.filter((_, n) => n !== i))}><Trash2 size={16} /></Button>
                </div>
            ))}
            <Button type="button" size="sm" variant="secondary" onClick={() => onChange([...steps, { title: '', done: false }])}><Plus size={14} />{tr('Add a step', 'إضافة خطوة')}</Button>
        </div>
    );
}

export const stepsDone = (steps: Row[] | undefined): string => `${(steps ?? []).filter((s) => s.done).length}/${(steps ?? []).length}`;
