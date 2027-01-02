'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';
import { ComponentPropsWithoutRef, KeyboardEvent, Ref, useEffect, useRef, useState } from 'react';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { Changed, changed, FRAME, INNER, latin } from './events';

export type NumberInputProps = Omit<ComponentPropsWithoutRef<'input'>, 'onChange' | 'value' | 'type' | 'defaultValue'> & {
    value?: string | number | null; defaultValue?: string | number; ref?: Ref<HTMLInputElement>; onChange?: (e: Changed) => void;
};
const WHOLE = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
/** What the pages get: a number in text, or nothing while it is not one yet. */
const clean = (text: string): string => { const t = latin(text).replace(/\s/g, '').replace(/^(-?\d+),(\d{1,2})$/, '$1.$2').replace(/,/g, ''); return WHOLE.test(t) ? t.replace(/\.$/, '') : ''; };

/** A number, typed in Arabic or Latin digits, with its limits kept. */
export function NumberInput({ value, defaultValue, min, max, step, onChange, onKeyDown, onBlur, className, disabled, readOnly, required, name, style, ref, ...rest }: NumberInputProps) {
    const { lang } = useTranslation();
    const field = useRef<HTMLInputElement>(null);
    const given = value === undefined ? undefined : String(value ?? '');
    const [text, setText] = useState(given ?? String(defaultValue ?? ''));
    const told = useRef(given ?? String(defaultValue ?? ''));
    // The page changed it: what was typed here is out of date.
    if (given !== undefined && given !== told.current && given !== clean(text)) { told.current = given; setText(given); } else if (given !== undefined) told.current = given;
    const ar = lang === 'ar';
    const fault = (t: string): string => {
        if (!t) return '';
        const n = Number(clean(t));
        if (!clean(t)) return ar ? 'اكتب رقمًا.' : 'Write a number.';
        if (min !== undefined && min !== '' && n < Number(min)) return ar ? `أقل رقم مسموح ${min}.` : `The least is ${min}.`;
        if (max !== undefined && max !== '' && n > Number(max)) return ar ? `أكبر رقم مسموح ${max}.` : `The most is ${max}.`;
        const by = step === 'any' ? 0 : Number(step ?? 1);
        const from = Number(min ?? 0) || 0;
        if (by && Math.abs(Math.round((n - from) / by) - (n - from) / by) > 1e-6) return by === 1 ? (ar ? 'اكتب رقمًا صحيحًا بدون كسور.' : 'Write a whole number.') : (ar ? `يجب أن يكون بخطوات ${by}.` : `It goes in steps of ${by}.`);
        return '';
    };
    const problem = fault(text);
    useEffect(() => { field.current?.setCustomValidity(problem); }, [problem]);
    const say = (next: string) => {
        setText(next);
        const c = clean(next);
        // Half a number, such as "-", empties the field for the page but not for whoever types.
        if (c === told.current) return;
        told.current = c;
        onChange?.(changed(c, { name, type: 'number', from: field.current }));
    };
    const nudge = (by: 1 | -1) => {
        if (disabled || readOnly) return;
        const size = step === 'any' || !step ? 1 : Number(step);
        const digits = (String(size).split('.')[1] ?? '').length;
        const kept = (String(clean(text)).split('.')[1] ?? '').length;
        let n = Number(clean(text) || 0) + by * size;
        if (min !== undefined && min !== '') n = Math.max(Number(min), n);
        if (max !== undefined && max !== '') n = Math.min(Number(max), n);
        say(String(Number(n.toFixed(Math.max(digits, kept)))));
    };
    const keys = (e: KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        nudge(e.key === 'ArrowUp' ? 1 : -1);
    };
    const arrow = 'grid h-1/2 w-5 place-items-center text-carbon-500 hover:text-carbon-900';
    return (
        <span data-control style={style} className={cn('group/number relative', FRAME, className)}>
            <input
                {...rest} ref={(el) => { field.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el; }}
                type="text" inputMode={Number(min) >= 0 && (step === undefined || Number.isInteger(Number(step))) ? 'numeric' : 'decimal'} autoComplete="off" data-kind="number" data-value={clean(text)}
                role="spinbutton" aria-valuenow={clean(text) ? Number(clean(text)) : undefined} aria-valuemin={min === undefined || min === '' ? undefined : Number(min)} aria-valuemax={max === undefined || max === '' ? undefined : Number(max)}
                name={name} required={required} disabled={disabled} readOnly={readOnly} value={text}
                onChange={(e) => say(e.target.value)} onKeyDown={keys} onBlur={(e) => { const c = clean(text); if (c && c !== text) setText(c); onBlur?.(e); }}
                className={cn(INNER, 'tabular-nums')}
            />
            {!disabled && !readOnly && (
                // For the mouse only: the keyboard has its own arrows.
                <span aria-hidden className="absolute inset-y-0 end-0.5 flex w-5 flex-col opacity-0 transition-opacity group-focus-within/number:opacity-100 group-hover/number:opacity-100 max-sm:hidden">
                    <span className={cn(arrow, 'items-end')} onMouseDown={(e) => { e.preventDefault(); nudge(1); }}><ChevronUp size={12} /></span>
                    <span className={cn(arrow, 'items-start')} onMouseDown={(e) => { e.preventDefault(); nudge(-1); }}><ChevronDown size={12} /></span>
                </span>
            )}
        </span>
    );
}
