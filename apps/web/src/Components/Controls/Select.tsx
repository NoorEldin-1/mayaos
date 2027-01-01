'use client';

import { Check, ChevronDown, Search } from 'lucide-react';
import { Children, ComponentPropsWithoutRef, Fragment, isValidElement, KeyboardEvent, ReactElement, ReactNode, Ref, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { Changed, changed } from './events';
import { Pop } from './Pop';

interface Item { value: string; text: string; disabled: boolean; hidden: boolean; group?: string }
type Props = Record<string, unknown> & { children?: ReactNode };

const words = (node: ReactNode): string => Children.toArray(node).map((n) => (isValidElement(n) ? words((n.props as Props).children) : String(n))).join('');
function read(children: ReactNode, group?: string, shut = false): Item[] {
    return Children.toArray(children).flatMap((node): Item[] => {
        if (!isValidElement(node)) return [];
        const { type, props } = node as ReactElement<Props>;
        if (type === Fragment) return read(props.children, group, shut);
        if (type === 'optgroup') return read(props.children, String(props.label ?? ''), Boolean(props.disabled));
        if (type !== 'option') return [];
        const text = words(props.children) || String(props.label ?? '');
        return [{ value: String(props.value ?? text), text, disabled: shut || Boolean(props.disabled), hidden: Boolean(props.hidden), group }];
    });
}

export type SelectProps = Omit<ComponentPropsWithoutRef<'button'>, 'onChange' | 'value' | 'defaultValue' | 'type'> & {
    value?: string | number; defaultValue?: string | number; required?: boolean; children?: ReactNode; ref?: Ref<HTMLButtonElement>;
    onChange?: (e: Changed<HTMLButtonElement>) => void;
};
/** From this many choices on, there is a box to look for one. */
const MANY = 9;

/** A list to choose one from. Its children are <option> and <optgroup>, as in the browser's own. */
export function Select({ value, defaultValue, required, name, children, onChange, className, disabled, onKeyDown, ref, ...rest }: SelectProps) {
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const id = useId();
    const items = useMemo(() => read(children), [children]);
    const [own, setOwn] = useState(String(defaultValue ?? ''));
    const [open, setOpen] = useState(false);
    const [at, setAt] = useState(-1);
    const [q, setQ] = useState('');
    const button = useRef<HTMLButtonElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const typed = useRef({ text: '', when: 0 });
    const held = String(value ?? own);
    // As in the browser: a value that is not on the list shows its first choice.
    const now = items.find((i) => i.value === held) ?? items.find((i) => !i.disabled);
    const offered = items.filter((i) => !i.hidden);
    const many = offered.length >= MANY;
    const shown = q.trim() ? offered.filter((i) => i.text.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())) : offered;

    const show = (from?: number) => { if (disabled || open) return; setQ(''); setAt(from ?? offered.findIndex((i) => i.value === now?.value)); setOpen(true); };
    const close = () => setOpen(false);
    const pick = (item: Item | undefined) => {
        if (!item || item.disabled) return;
        close();
        button.current?.focus();
        if (item.value === held && value !== undefined) return;
        setOwn(item.value);
        onChange?.(changed(item.value, { name, type: 'select-one', from: button.current }));
        button.current?.dispatchEvent(new CustomEvent('control:changed', { bubbles: true }));
    };
    const step = (from: number, by: 1 | -1): number => {
        for (let i = from + by; i >= 0 && i < shown.length; i += by) if (!shown[i].disabled) return i;
        return from;
    };
    const jump = (key: string, list: Item[], from: number): number => {
        const t = typed.current;
        t.text = Date.now() - t.when > 700 ? key : t.text + key;
        t.when = Date.now();
        const fits = (i: Item) => !i.disabled && i.text.toLocaleLowerCase().startsWith(t.text.toLocaleLowerCase());
        const next = list.findIndex((i, n) => n > (t.text.length > 1 ? from - 1 : from) && fits(i));
        return next >= 0 ? next : list.findIndex(fits);
    };
    const keys = (e: KeyboardEvent<HTMLElement>) => {
        if (e.nativeEvent.isComposing) return;
        const letter = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
        if (!open) {
            if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); } else if (letter && !disabled) { const n = jump(e.key, offered, -1); show(n >= 0 ? n : undefined); }
            return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt(step(at, e.key === 'ArrowDown' ? 1 : -1)); } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); setAt(e.key === 'Home' ? step(-1, 1) : step(shown.length, -1)); } else if (e.key === 'Enter' || (e.key === ' ' && !many)) { e.preventDefault(); pick(shown[at]); } else if (e.key === 'Tab') { close(); button.current?.focus(); } else if (letter && !many) setAt(Math.max(jump(e.key, shown, at), 0));
    };
    useEffect(() => { if (open && many) search.current?.focus({ preventScroll: true }); }, [open, many]);
    useEffect(() => { if (open) document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' }); }, [open, at, id]);

    return (
        <>
            <button
                {...rest} type="button" role="combobox" disabled={disabled} data-value={now?.value ?? ''}
                ref={(el) => { button.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el; }}
                aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-required={required || undefined} aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined}
                onClick={() => (open ? close() : show())} onKeyDown={(e) => { onKeyDown?.(e); if (!e.defaultPrevented) keys(e); }}
                className={cn('relative inline-flex min-w-0 max-w-full cursor-pointer items-center justify-between gap-2 text-start focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-60', className, open && 'border-carbon-400')}
            >
                <span dir="auto" className="min-w-0 flex-1 truncate">{now?.text || '\u00a0'}</span>
                <ChevronDown size={15} aria-hidden className={cn('shrink-0 text-carbon-500 transition-transform', open && 'rotate-180')} />
                {/* The form asks this one whether something was chosen. */}
                {(name || required) && <input tabIndex={-1} aria-hidden name={name} required={required} disabled={disabled} value={now?.value ?? ''} onChange={() => undefined} className="pointer-events-none absolute inset-0 size-full opacity-0" />}
            </button>
            <Pop anchor={button} open={open} onClose={close}>
                {many && (
                    <div className="flex shrink-0 items-center gap-2 border-b border-carbon-200 px-3">
                        <Search size={15} aria-hidden className="shrink-0 text-carbon-500" />
                        <input ref={search} value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={keys} dir="auto" autoComplete="off" aria-controls={id} aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} aria-label={tr('Look in the list', 'ابحث في القائمة')} placeholder={tr('Look in the list', 'ابحث في القائمة')} className="h-11 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-carbon-400" />
                    </div>
                )}
                <div role="listbox" id={id} aria-label={rest['aria-label']} className="min-h-0 flex-1 overflow-y-auto p-1">
                    {shown.map((item, i) => (
                        <Fragment key={`${item.value}-${i}`}>
                            {item.group !== undefined && item.group !== shown[i - 1]?.group && <div className="px-2.5 pb-1 pt-2.5 text-xs font-medium text-carbon-500">{item.group}</div>}
                            <div
                                role="option" id={`${id}-${i}`} data-value={item.value} aria-selected={item.value === now?.value} aria-disabled={item.disabled || undefined}
                                onMouseDown={(e) => e.preventDefault()} onMouseMove={() => at !== i && setAt(i)} onClick={() => pick(item)}
                                className={cn('flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 max-sm:min-h-11', i === at && 'bg-carbon-100', item.value === now?.value && 'font-semibold', item.disabled && 'cursor-not-allowed opacity-50')}
                            >
                                <span dir="auto" className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.text || '\u00a0'}</span>
                                {item.value === now?.value && <Check size={15} aria-hidden className="shrink-0 text-warning" />}
                            </div>
                        </Fragment>
                    ))}
                    {!shown.length && <p className="px-3 py-4 text-center text-body-sm text-carbon-500">{tr('Nothing by that name.', 'لا يوجد شيء بهذا الاسم.')}</p>}
                </div>
            </Pop>
        </>
    );
}
