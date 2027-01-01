'use client';

import { Check as Tick } from 'lucide-react';
import { ComponentPropsWithoutRef, KeyboardEvent, Ref, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Changed, changed } from './events';

export type CheckProps = Omit<ComponentPropsWithoutRef<'button'>, 'onChange' | 'value' | 'type' | 'defaultChecked'> & {
    type?: 'checkbox' | 'radio' | 'switch'; value?: string | number; checked?: boolean; defaultChecked?: boolean; required?: boolean; ref?: Ref<HTMLButtonElement>;
    onChange?: (e: Changed<HTMLButtonElement>) => void;
};

/** A yes or no, one of several, or a switch. A label around it or beside it presses it, as usual. */
export function Check({ type = 'checkbox', value = 'on', checked, defaultChecked = false, required, name, disabled, onChange, className, onKeyDown, ref, ...rest }: CheckProps) {
    const button = useRef<HTMLButtonElement>(null);
    const [own, setOwn] = useState(defaultChecked);
    const on = checked ?? own;
    const press = () => {
        if (type === 'radio' && on) return;
        setOwn(!on);
        onChange?.(changed(String(value), { checked: !on, name, type, from: button.current }));
        button.current?.dispatchEvent(new CustomEvent('control:changed', { bubbles: true }));
    };
    const keys = (e: KeyboardEvent<HTMLButtonElement>) => {
        onKeyDown?.(e);
        if (e.key === 'Enter' && type !== 'switch') { e.preventDefault(); e.currentTarget.closest('form')?.requestSubmit(); }
        if (type !== 'radio' || !e.key.startsWith('Arrow')) return;
        e.preventDefault();
        const scope = e.currentTarget.closest('[role="radiogroup"], fieldset, form') ?? document;
        const all = [...scope.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')].filter((r) => !name || r.dataset.group === name);
        const next = all[(all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' || e.key === (document.documentElement.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight') ? 1 : -1) + all.length) % all.length];
        next?.focus();
        next?.click();
    };
    return (
        <button
            {...rest} type="button" role={type} aria-checked={on} aria-required={required || undefined} data-group={type === 'radio' ? name : undefined} disabled={disabled}
            ref={(el) => { button.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el; }}
            onClick={(e) => { rest.onClick?.(e); if (!e.defaultPrevented) press(); }} onKeyDown={keys}
            className={className?.includes('sr-only') ? 'sr-only' : cn(
                'relative inline-flex shrink-0 cursor-pointer items-center justify-center border align-middle transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-50',
                // A finger needs more room than the drawing takes.
                'max-sm:before:absolute max-sm:before:-inset-3',
                type === 'switch' ? 'h-6 w-10 rounded-full' : 'size-5', type === 'radio' && 'rounded-full', type === 'checkbox' && 'rounded-[6px]',
                on ? 'border-pulse-600 bg-pulse-600 text-white' : 'border-carbon-400 bg-card hover:border-carbon-600', className,
            )}
        >
            {type === 'switch' ? <span aria-hidden className={cn('absolute start-0.5 size-[18px] rounded-full transition-transform', on ? 'translate-x-4 bg-white rtl:-translate-x-4' : 'bg-carbon-400')} />
                : type === 'radio' ? on && <span aria-hidden className="size-2 rounded-full bg-white" />
                    : on && <Tick size={14} strokeWidth={3} aria-hidden />}
            {/* The form asks this one. */}
            {(name || required) && <input type={type === 'radio' ? 'radio' : 'checkbox'} tabIndex={-1} aria-hidden name={name} value={value} required={required} disabled={disabled} checked={on} onChange={() => undefined} className="pointer-events-none absolute inset-0 size-full opacity-0" />}
        </button>
    );
}
