import { CSSProperties, ReactNode, useRef } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';

/** One answer of a line. Its name stands above it: once in a table, and on every line where the lines are cards. */
export function Cell({ name, className, children }: { name: string; className?: string; children: ReactNode }) {
    return <div className={cn('min-w-0', className)}><span aria-hidden className="line-name mb-1.5 block truncate text-xs font-medium text-carbon-500">{name}</span>{children}</div>;
}

/** Lines that are written one under the other: a table on a wide window, cards on a phone. */
export function LineRows<T>({ rows, cols, children, onAdd, onRemove, least = 0, foot }: {
    rows: readonly T[]; /** Widths of the answers, as a grid writes them. */ cols: string; children: (row: T, index: number) => ReactNode;
    onAdd: () => void; onRemove: (index: number) => void; /** So many always stay. */ least?: number; foot?: ReactNode;
}) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const box = useRef<HTMLDivElement>(null);
    const add = () => {
        onAdd();
        // The new line is ready to be written in.
        requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.line:last-child :is(input, button)')?.focus());
    };
    return (
        <div className="rounded-xl border border-carbon-200 bg-carbon-50 px-3 pb-3 pt-1.5">
            <div ref={box} className="lines" style={{ '--cols': `${cols} 2.5rem` } as CSSProperties}>
                {rows.map((row, i) => (
                    <div key={i} className="line">
                        {children(row, i)}
                        <Cell name={'\u00a0'} className="line-off">
                            <Button type="button" variant="ghost" className="h-10 px-2.5" disabled={rows.length <= least} aria-label={tr('Remove line', 'حذف البند')} onClick={() => onRemove(i)}><Trash2 size={16} /></Button>
                        </Cell>
                    </div>
                ))}
            </div>
            <div className={cn('flex flex-wrap items-center justify-between gap-3', rows.length > 0 ? 'mt-1.5' : 'pt-1.5')}>
                <Button type="button" variant="secondary" size="sm" onClick={add}><Plus size={14} />{tr('Add a line', 'إضافة بند')}</Button>
                {foot}
            </div>
        </div>
    );
}
