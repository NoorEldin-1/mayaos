'use client';

import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Clock } from 'lucide-react';
import { ComponentPropsWithoutRef, KeyboardEvent, Ref, useEffect, useRef, useState } from 'react';
import { useTranslation } from '@hooks/useTranslation';
import { cn } from '@/lib/utils';
import { flushSync } from 'react-dom';
import { Changed, changed, FRAME, INNER, latin } from './events';
import { Pop } from './Pop';

type Kind = 'date' | 'time' | 'datetime-local' | 'month';
export type DateInputProps = Omit<ComponentPropsWithoutRef<'input'>, 'onChange' | 'value' | 'type' | 'defaultValue' | 'min' | 'max'> & {
    type?: Kind; value?: string | null; defaultValue?: string; min?: string; max?: string; ref?: Ref<HTMLInputElement>; onChange?: (e: Changed) => void;
};

const two = (n: number | string) => String(n).padStart(2, '0');
/** The day in the form the API reads, or nothing when the calendar ends there. */
const iso = (y: number, m: number, d: number) => { const t = new Date(0); t.setUTCFullYear(y, m, d); return t.getUTCFullYear() < 1 || t.getUTCFullYear() > 9999 ? '' : `${String(t.getUTCFullYear()).padStart(4, '0')}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`; };
const today = () => { const t = new Date(); return iso(t.getFullYear(), t.getMonth(), t.getDate()); };

function readDay(text: string): string {
    const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
    const other = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
    const [y, mo, d] = m ? [m[1], m[2], m[3]] : other ? [other[3], other[2], other[1]] : ['', '', ''];
    // Date.UTC would read the year 26 as 1926.
    const at = new Date(0);
    if (y) at.setUTCFullYear(Number(y), Number(mo) - 1, Number(d));
    const made = y && `${String(at.getUTCFullYear()).padStart(4, '0')}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
    // The 31st of February is not a day.
    return made === `${y}-${two(mo)}-${two(d)}` && Number(y) > 0 ? made : '';
}
function readTime(text: string): string {
    const m = /^(\d{1,2}):(\d{1,2})(?::\d{2}(?:\.\d+)?)?\s*(am|pm|ص|م)?$/i.exec(text);
    if (!m) return '';
    const late = /^(pm|م)$/i.test(m[3] ?? '');
    const hour = m[3] ? (Number(m[1]) % 12) + (late ? 12 : 0) : Number(m[1]);
    return hour < 24 && Number(m[2]) < 60 ? `${two(hour)}:${two(m[2])}` : '';
}
/** What was typed, in the form the API reads, or nothing when it is no date. */
function read(kind: Kind, typed: string): string {
    const text = latin(typed).replace(/[\u200e\u200f]/g, '').trim();
    if (kind === 'date') return readDay(text);
    if (kind === 'time') return readTime(text);
    if (kind === 'month') {
        const m = /^(\d{4})[-/.](\d{1,2})$/.exec(text) ?? /^(\d{1,2})[-/.](\d{4})$/.exec(text)?.map((x, i, a) => (i === 1 ? a[2] : i === 2 ? a[1] : x));
        return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[1]}-${two(m[2])}` : '';
    }
    const [, day = '', time = ''] = /^(\S+?)(?:[T\s]+|,\s*)(.+)$/.exec(text) ?? [];
    return readDay(day) && readTime(time) ? `${readDay(day)}T${readTime(time)}` : '';
}

/** A day, a time, both, or a month: typed, or picked from a calendar of our own. */
export function DateInput({ type: kind = 'date', value, defaultValue, min, max, onChange, onFocus, onBlur, onKeyDown, className, disabled, readOnly, required, name, style, ref, ...rest }: DateInputProps) {
    const { lang, isRtl } = useTranslation();
    const ar = lang === 'ar';
    const tr = (en: string, arabic: string) => (ar ? arabic : en);
    const locale = ar ? 'ar-EG-u-nu-latn' : 'en-GB';
    const frame = useRef<HTMLSpanElement>(null);
    const field = useRef<HTMLInputElement>(null);
    const [own, setOwn] = useState(defaultValue ?? '');
    const held = (value === undefined ? own : value ?? '').slice(0, kind === 'datetime-local' ? 16 : kind === 'date' ? 10 : kind === 'month' ? 7 : 5);
    /** What is being typed. Null shows the date in words. */
    const [draft, setDraft] = useState<string | null>(null);
    const [open, setOpen] = useState(false);
    const day = kind === 'date' ? held : kind === 'datetime-local' ? held.slice(0, 10) : '';
    const time = kind === 'time' ? held : kind === 'datetime-local' ? held.slice(11) : '';
    const [cursor, setCursor] = useState(day || today());

    const write = (v: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(`${v}T00:00:00Z`));
    const inWords = !held ? '' : kind === 'time' ? held : kind === 'month' ? write(`${held}-01`, { month: 'long', year: 'numeric' }) : `${write(day, { day: 'numeric', month: 'short', year: 'numeric' })}${time ? `${ar ? '، ' : ', '}${time}` : ''}`;
    const plain = held.replace('T', ' ');
    const hint = { date: '2027-01-31', time: '14:30', 'datetime-local': '2027-01-31 14:30', month: '2027-01' }[kind];
    const typed = draft?.trim() ?? '';
    const wrong = typed && !read(kind, typed) ? tr(`Write it like ${hint}.`, `اكتبه بالشكل ${hint}.`)
        : held && min && held < min ? tr(`Not before ${min.replace('T', ' ')}.`, `ليس قبل ${min.replace('T', ' ')}.`)
            : held && max && held > max ? tr(`Not after ${max.replace('T', ' ')}.`, `ليس بعد ${max.replace('T', ' ')}.`) : '';
    useEffect(() => { field.current?.setCustomValidity(wrong); }, [wrong]);

    const say = (next: string) => {
        if (next === held) return;
        setOwn(next);
        onChange?.(changed(next, { name, type: kind, from: field.current }));
        field.current?.dispatchEvent(new CustomEvent('control:changed', { bubbles: true }));
    };
    const type = (text: string) => { setDraft(text); const got = read(kind, text); if (got) { say(got); if (kind !== 'time' && kind !== 'month') setCursor(got.slice(0, 10)); } else say(''); };
    const show = () => { if (disabled || readOnly) return; setCursor(day || (kind === 'month' && held ? `${held}-01` : min && today() < min.slice(0, 10) ? min.slice(0, 10) : today())); setOpen(true); };
    const close = () => { setOpen(false); setDraft(null); };
    const shut = (d: string) => Boolean((min && d < min.slice(0, d.length)) || (max && d > max.slice(0, d.length)));
    const pickDay = (d: string) => { if (shut(d)) return; setDraft(null); setCursor(d); if (kind === 'date') { say(d); close(); field.current?.focus(); setDraft(null); } else say(`${d}T${time || '09:00'}`); };
    const pickTime = (h: string, m: string) => { setDraft(null); say(kind === 'time' ? `${h}:${m}` : `${day || cursor}T${h}:${m}`); };

    const [y, m] = cursor.split('-').map(Number);
    const move = (by: number, months = 0) => { const at = new Date(`${cursor}T00:00:00Z`); const last = new Date(0); last.setUTCFullYear(at.getUTCFullYear(), at.getUTCMonth() + months + 1, 0); const next = months ? iso(at.getUTCFullYear(), at.getUTCMonth() + months, Math.min(at.getUTCDate(), last.getUTCDate())) : iso(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + by); if (next) setCursor(next); };
    const grid = useRef<HTMLDivElement>(null);
    const byKey = useRef(false);
    useEffect(() => { if (open && byKey.current) grid.current?.querySelector<HTMLElement>('[data-at="true"]')?.focus(); }, [cursor, open]);
    const keys = (e: KeyboardEvent) => {
        const side = isRtl ? -1 : 1;
        const go: Record<string, [number, number?]> = kind === 'month'
            ? { ArrowRight: [0, side], ArrowLeft: [0, -side], ArrowDown: [0, 3], ArrowUp: [0, -3], PageDown: [0, 12], PageUp: [0, -12] }
            : { ArrowRight: [side], ArrowLeft: [-side], ArrowDown: [7], ArrowUp: [-7], PageDown: [0, 1], PageUp: [0, -1] };
        if (!go[e.key]) return;
        e.preventDefault();
        byKey.current = true;
        move(...go[e.key]);
    };
    // The week starts on Saturday in Arabic and on Monday in English.
    const first = ar ? 6 : 1;
    const before = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() - first + 7) % 7;
    const days = Array.from({ length: 42 }, (_, i) => iso(y, m - 1, i - before + 1)).filter((d, i) => !d || i < 35 || Number(d.slice(8)) > 20 || d.slice(0, 7) === cursor.slice(0, 7)).slice(0, 42);
    const nav = 'grid size-8 place-items-center rounded-lg text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900 max-sm:size-11';
    const arrow = (label: string, by: number, Icon: typeof ChevronLeft) => <button type="button" aria-label={label} className={nav} onClick={() => { byKey.current = false; move(0, by); }}><Icon size={16} aria-hidden className="rtl:-scale-x-100" /></button>;
    const column = (label: string, count: number, by: number, now: string, pick: (v: string) => void) => (
        <div role="listbox" aria-label={label} tabIndex={-1} className="h-full max-h-64 w-16 overflow-y-auto p-1">
            {[...new Set([...Array.from({ length: count }, (_, i) => two(i * by)), ...(now ? [now] : [])])].sort().map((v) => (
                <button key={v} type="button" role="option" aria-selected={v === now} ref={(el) => { if (v === now && open) el?.scrollIntoView({ block: 'nearest' }); }} onClick={() => pick(v)} className={cn('block h-8 w-full rounded-lg text-center tabular-nums max-sm:h-11', v === now ? 'bg-pulse-600 font-semibold text-white' : 'hover:bg-carbon-100')}>{v}</button>
            ))}
        </div>
    );
    const Icon = kind === 'time' ? Clock : CalendarDays;
    return (
        <span ref={frame} data-control style={style} className={cn('relative', FRAME, className)}>
            <input
                {...rest} ref={(el) => { field.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el; }}
                type="text" autoComplete="off" spellCheck={false} data-kind={kind} data-value={held} name={name} required={required} disabled={disabled} readOnly={readOnly} placeholder={rest.placeholder ?? hint}
                value={draft ?? inWords} onChange={(e) => type(e.target.value)}
                onFocus={(e) => { const el = e.currentTarget; /* At once: words that change later would lose what is marked, and typing would go behind them. */ flushSync(() => setDraft(plain)); if (el.matches(':focus-visible')) el.select(); onFocus?.(e); }} onBlur={(e) => { if (!wrong || read(kind, draft ?? '')) setDraft(null); onBlur?.(e); }}
                onKeyDown={(e) => { onKeyDown?.(e); if (e.key === 'ArrowDown' && !e.defaultPrevented) { e.preventDefault(); byKey.current = true; show(); } }}
                className={cn(INNER, 'tabular-nums')}
            />
            <button type="button" disabled={disabled || readOnly} tabIndex={-1} aria-hidden onMouseDown={(e) => e.preventDefault()} onClick={() => { byKey.current = false; if (open) close(); else show(); }} className="-me-1 ms-1 grid size-7 shrink-0 place-items-center rounded-md text-carbon-500 hover:bg-carbon-100 hover:text-carbon-900"><Icon size={15} /></button>
            <Pop anchor={frame} open={open} onClose={close} width={kind === 'time' ? 148 : kind === 'datetime-local' ? 436 : 292} most={420}>
                <div role="group" aria-label={kind === 'time' ? tr('Choose a time', 'اختر الوقت') : tr('Choose a date', 'اختر التاريخ')} className="flex min-h-0 flex-1 overflow-y-auto max-sm:flex-col">
                    {kind !== 'time' && (
                        <div className="min-w-0 flex-1 p-3">
                            <div className="mb-2 flex items-center">
                                {arrow(tr('Previous year', 'السنة السابقة'), -12, ChevronsLeft)}
                                {kind !== 'month' && arrow(tr('Previous month', 'الشهر السابق'), -1, ChevronLeft)}
                                <p aria-live="polite" className="min-w-0 flex-1 text-center text-sm font-semibold">{kind === 'month' ? y : write(cursor, { month: 'long', year: 'numeric' })}</p>
                                {kind !== 'month' && arrow(tr('Next month', 'الشهر التالي'), 1, ChevronRight)}
                                {arrow(tr('Next year', 'السنة التالية'), 12, ChevronsRight)}
                            </div>
                            <div ref={grid} onKeyDown={keys} className={cn('grid gap-0.5', kind === 'month' ? 'grid-cols-3' : 'grid-cols-7')}>
                                {kind === 'month'
                                    ? Array.from({ length: 12 }, (_, i) => `${y}-${two(i + 1)}`).map((v) => <button key={v} type="button" data-at={v === cursor.slice(0, 7)} tabIndex={v === cursor.slice(0, 7) ? 0 : -1} disabled={shut(v)} aria-pressed={v === held} onClick={() => { say(v); close(); field.current?.focus(); setDraft(null); }} className={cn('h-10 rounded-lg text-sm disabled:opacity-35 max-sm:h-11', v === held ? 'bg-pulse-600 font-semibold text-white' : 'hover:bg-carbon-100')}>{write(`${v}-01`, { month: 'short' })}</button>)
                                    : (
                                        <>
                                            {days.slice(0, 7).map((d) => <span key={d} aria-hidden className="py-1 text-center text-xs text-carbon-500">{write(d, { weekday: ar ? 'narrow' : 'short' }).slice(0, 2)}</span>)}
                                            {days.map((d, i) => (!d ? <span key={`end-${i}`} /> : (
                                                <button
                                                    key={d} type="button" data-at={d === cursor} tabIndex={d === cursor ? 0 : -1} disabled={shut(d)} aria-pressed={d === day} aria-current={d === today() ? 'date' : undefined} aria-label={write(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} onClick={() => pickDay(d)}
                                                    className={cn('grid h-9 place-items-center rounded-lg text-sm tabular-nums disabled:opacity-35 max-sm:h-11', d === day ? 'bg-pulse-600 font-semibold text-white' : 'hover:bg-carbon-100', d.slice(0, 7) !== cursor.slice(0, 7) && d !== day && 'text-carbon-400', d === today() && d !== day && 'ring-1 ring-inset ring-blaze-400')}
                                                >
                                                    {Number(d.slice(8))}
                                                </button>
                                            )))}
                                        </>
                                    )}
                            </div>
                        </div>
                    )}
                    {(kind === 'time' || kind === 'datetime-local') && (
                        <div dir="ltr" className={cn('flex justify-center', kind !== 'time' && 'border-carbon-200 max-sm:border-t sm:border-s')}>
                            {column(tr('Hours', 'الساعات'), 24, 1, time.slice(0, 2), (h) => pickTime(h, time.slice(3) || '00'))}
                            {column(tr('Minutes', 'الدقائق'), 12, 5, time.slice(3), (x) => pickTime(time.slice(0, 2) || '09', x))}
                        </div>
                    )}
                </div>
                <div className="flex shrink-0 items-center justify-between gap-2 border-t border-carbon-200 px-3 py-2 text-xs font-semibold">
                    {required ? <span /> : <button type="button" className="rounded-md px-2 py-1.5 text-carbon-600 hover:bg-carbon-100" onClick={() => { say(''); close(); field.current?.focus(); setDraft(null); }}>{tr('Clear', 'مسح')}</button>}
                    {kind === 'date' && !shut(today()) && <button type="button" className="rounded-md px-2 py-1.5 text-carbon-900 hover:bg-carbon-100" onClick={() => pickDay(today())}>{tr('Today', 'اليوم')}</button>}
                    {(kind === 'time' || kind === 'datetime-local') && <button type="button" className="rounded-md bg-carbon-900 px-3 py-1.5 text-carbon-0" onClick={() => { close(); field.current?.focus(); setDraft(null); }}>{tr('Done', 'تم')}</button>}
                </div>
            </Pop>
        </span>
    );
}
