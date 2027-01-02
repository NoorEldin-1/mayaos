'use client';

/** The parts every business section is built from. */
import { Check, DateInput, NumberInput, Select, type Changed, TextArea } from '@components/Controls';
import axios from 'axios';
import { ArrowLeft, Check as Tick, ChevronLeft, ChevronRight, Copy, Download, Lock, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { FormEvent, ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Details, Stage, usePicked, type Item } from '@components/Scene';
import AppLayout from '@components/Layout/AppLayout';
import { SectionUsage } from '@components/Layout/UsageGauge';
import Button from '@components/UI/Button';
import PageHeader from '@components/UI/PageHeader';
import Tabs from '@components/UI/Tabs';
import { useTranslation } from '@hooks/useTranslation';
import { Head, usePage } from '@/lib/inertia';
import { sectionOfUrl } from '@/lib/sections';
import { cn } from '@/lib/utils';
import { type Look, useModalStore } from '@stores/useModalStore';
import { useToastStore } from '@stores/useToastStore';
import { fieldErrors, messageOf } from './messages';

export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** The same words in English and Arabic. */
export type Words = readonly [en: string, ar: string];
export type Option = readonly [value: string, label: Words];

/* ── Language, numbers, dates ─────────────────────────────────────────── */

export function useWords() {
    const { t, lang, isRtl } = useTranslation();
    const ar = lang === 'ar';
    const locale = ar ? 'ar-EG-u-nu-latn' : 'en-GB';
    const day = { day: 'numeric', month: 'short', year: 'numeric' } as const;
    // In Arabic text the sign of the dollar would jump in front of its letters.
    const dollars = ar ? '\u200eUS$$\u200e' : 'US$$';
    return {
        t, lang, isRtl,
        tr: (en: string, arabic: string) => (ar ? arabic : en),
        say: (words: Words) => words[ar ? 1 : 0],
        label: (options: readonly Option[], value: unknown) => options.find(([v]) => v === value)?.[1][ar ? 1 : 0] ?? String(value ?? ''),
        num: (n: number, digits = 0) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(n),
        money: (n: number, currency = 'USD') => new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n).replace('US$', dollars),
        /** A calendar day: the same everywhere in the world. */
        day: (d: string | null | undefined) => (d ? new Intl.DateTimeFormat(locale, { ...day, timeZone: 'UTC' }).format(new Date(d)) : '—'),
        month: (m: string) => new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`)),
        /** A moment, in the reader's own time. */
        moment: (d: string | null | undefined) => (d ? new Intl.DateTimeFormat(locale, { ...day, hour: '2-digit', minute: '2-digit' }).format(new Date(d)) : '—'),
        clock: (d: string) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(d)),
        hours: (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`,
    };
}

export const isoToday = (add = 0): string => {
    const d = new Date(Date.now() + add * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/* ── Data ─────────────────────────────────────────────────────────────── */

export function useIsAdmin(): boolean {
    return ['ADMIN', 'SUPERADMIN'].includes(usePage().props.role ?? '');
}

/** A shift manager and above: may finish what somebody else left half done. */
export function useIsManager(): boolean {
    return ['MANAGER', 'ADMIN', 'SUPERADMIN'].includes(usePage().props.role ?? '');
}

/** Reads an address and reads it again on `reload`. The old answer stays on screen meanwhile. */
export function useApi<T = Row>(url: string | null) {
    const { lang } = useTranslation();
    const [state, setState] = useState<{ data: T | null; error: unknown }>({ data: null, error: null });
    const [turn, setTurn] = useState(0);
    useEffect(() => {
        if (!url) return;
        let live = true;
        axios.get<T>(url).then(
            (r) => live && setState({ data: r.data, error: null }),
            (error: unknown) => live && setState((s) => ({ data: s.data, error })),
        );
        return () => { live = false; };
    }, [url, turn]);
    const reload = useCallback(() => setTurn((n) => n + 1), []);
    const setData = useCallback((data: T) => setState({ data, error: null }), []);
    return { data: state.data, error: state.error ? messageOf(state.error, lang) : null, reload, setData };
}

/** Runs one action at a time per key and says how it ended. */
export function useRun() {
    const { lang } = useTranslation();
    const show = useToastStore((s) => s.show);
    const [busy, setBusy] = useState<string | null>(null);
    const run = async <T,>(key: string, work: () => Promise<T>, done?: string): Promise<T | undefined> => {
        setBusy(key);
        try {
            const result = await work();
            if (done) show(done);
            return result;
        } catch (e) {
            show(messageOf(e, lang), 'error');
            return undefined;
        } finally {
            setBusy(null);
        }
    };
    return { busy, run, notice: (text: string, good = true) => show(text, good ? 'success' : 'error') };
}

export const post = <T = Row,>(url: string, body: object = {}) => axios.post<T>(url, body).then((r) => r.data);
export const patch = (url: string, body: object) => axios.patch<Row>(url, body).then((r) => r.data);

/* ── Page frame ───────────────────────────────────────────────────────── */

export interface Tab {
    key: string;
    label: Words;
    count?: number;
    /** Only admins see it. */
    admin?: boolean;
    /** Those who run a team see it, and admins. */
    manager?: boolean;
}

/** One section: title, purpose, tabs kept in the address (#tasks), and the open tab. */
export function Section({ module, tabs = [], start, admin, actions, children }: { module: string; tabs?: Tab[]; /** Opens here whatever the address says. */ start?: string; admin?: boolean; actions?: ReactNode; children: (tab: string, go: (tab: string) => void) => ReactNode }) {
    const { t, tr, say } = useWords();
    const isAdmin = useIsAdmin();
    const isManager = useIsManager();
    const shown = tabs.filter((tab) => (!tab.admin || isAdmin) && (!tab.manager || isManager));
    const [hash, setHash] = useState(() => start ?? window.location.hash.slice(1));
    useEffect(() => {
        const read = () => setHash(window.location.hash.slice(1));
        // While a link is being followed, the first look still sees the old address.
        if (!start) read();
        window.addEventListener('hashchange', read);
        return () => window.removeEventListener('hashchange', read);
    }, [start]);
    const active = shown.some((tab) => tab.key === hash) ? hash : (shown[0]?.key ?? '');
    const go = (key: string) => {
        history.replaceState(null, '', `#${key}`);
        setHash(key);
    };
    const title = t(`module.${module}`);
    const counted = sectionOfUrl(usePage().url);
    return (
        <AppLayout>
            <Head title={title} />
            <div className="break-words">
                <PageHeader title={title} subtitle={t(`module.${module}.mission`)} actions={admin && !isAdmin ? undefined : <>{counted && <SectionUsage section={counted} />}{actions}</>} />
                {admin && !isAdmin ? (
                    <Empty icon={<Lock size={20} />} text={tr('Only admins of this workspace can open this section.', 'هذا القسم متاح لمديري مساحة العمل فقط.')} />
                ) : (
                    <>
                        {shown.length > 1 && <Tabs tabs={shown.map((tab) => ({ key: tab.key, label: say(tab.label), count: tab.count }))} active={active} onChange={go} ariaLabel={title} />}
                        {children(active, go)}
                    </>
                )}
            </div>
        </AppLayout>
    );
}

export function Empty({ icon, text, action }: { icon?: ReactNode; text: ReactNode; action?: ReactNode }) {
    return (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-carbon-200 bg-card px-6 py-12 text-center">
            {icon && <span className="flex size-10 items-center justify-center rounded-xl bg-carbon-100 text-carbon-500">{icon}</span>}
            <p className="max-w-md text-pretty text-body-sm text-carbon-500 [overflow-wrap:anywhere]">{text}</p>
            {action}
        </div>
    );
}

export function Loading({ error, reload }: { error?: string | null; reload?: () => void }) {
    const { tr } = useWords();
    if (error) return <Empty text={error} action={reload && <Button variant="secondary" size="sm" onClick={reload}>{tr('Try again', 'إعادة المحاولة')}</Button>} />;
    return (
        <div role="status" aria-label={tr('Loading', 'جارٍ التحميل')} className="space-y-3">
            {[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-2xl bg-carbon-100" />)}
        </div>
    );
}

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';
const TONES: Record<Tone, string> = {
    neutral: 'bg-carbon-100 text-carbon-700',
    good: 'bg-success-bg text-success',
    warn: 'bg-warning-bg text-warning',
    bad: 'bg-error-bg text-error',
    info: 'bg-info-bg text-info',
};
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
    return <span className={cn('inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', TONES[tone])}>{children}</span>;
}

export function Back({ onClick }: { onClick: () => void }) {
    const { tr } = useWords();
    return (
        <button type="button" onClick={onClick} className="mb-4 inline-flex items-center gap-1.5 rounded-md text-body-sm font-medium text-carbon-500 hover:text-carbon-900">
            <ArrowLeft size={16} className="rtl:-scale-x-100" />
            {tr('Back', 'رجوع')}
        </button>
    );
}

/** Amounts by name, longest first. One ink, because the length already says it all. */
/** `of` is what a full bar stands for; without it, the longest one is full. */
export function Bars({ rows, empty, of }: { rows: { name: string; value: number; text: string }[]; empty: string; of?: number }) {
    const max = Math.max(...rows.map((r) => r.value), 0) && (of ?? Math.max(...rows.map((r) => r.value)));
    if (!max) return <p className="text-body-sm text-carbon-500">{empty}</p>;
    return (
        <ul className="space-y-3">
            {rows.map((r) => (
                <li key={r.name}>
                    <div className="mb-1 flex items-baseline justify-between gap-3 text-body-sm">
                        <span dir="auto" className="min-w-0 truncate text-carbon-700">{r.name}</span>
                        <span className="shrink-0 font-medium tabular-nums text-carbon-900">{r.text}</span>
                    </div>
                    <div className="h-2 rounded-full bg-carbon-200">
                        <div className="h-2 rounded-full bg-blaze-500" style={{ width: `${r.value ? Math.min(100, Math.max((r.value / max) * 100, 1)) : 0}%` }} />
                    </div>
                </li>
            ))}
        </ul>
    );
}

/** Columns over time for one or two series, with the numbers on hover, on focus and in a table. */
export function Columns({ rows, series, format, title }: { rows: { name: string; values: number[] }[]; series: string[]; format: (n: number) => string; title: string }) {
    const { tr } = useWords();
    const [at, setAt] = useState<number | null>(null);
    const max = Math.max(...rows.flatMap((r) => r.values), 1);
    const [table, setTable] = useState(false);
    const inks = ['bg-pulse-500', 'bg-carbon-300'];
    const row = at === null ? null : rows[at];
    return (
        <figure>
            <div className="mb-3 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-carbon-600">
                {row && <span className="font-semibold text-carbon-900">{row.name}</span>}
                {series.map((s, i) => (
                    <span key={s} className="inline-flex items-center gap-1.5">
                        <span className={cn('size-2.5 rounded-sm', inks[i])} aria-hidden />
                        {s}
                        {row && <span className="font-medium tabular-nums text-carbon-900">{format(row.values[i])}</span>}
                    </span>
                ))}
            </div>
            <div className="flex h-40 items-stretch gap-px border-b border-carbon-200 sm:gap-1" onMouseLeave={() => setAt(null)} aria-hidden>
                {rows.map((r, i) => (
                    <div key={r.name} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)} className={cn('flex min-w-0 flex-1 items-end justify-center gap-0.5 rounded-t', at === i && 'bg-carbon-50')}>
                        {r.values.map((v, s) => <div key={series[s]} className={cn('w-full max-w-4 rounded-t', at === i && s === 0 ? 'bg-blaze-400' : inks[s])} style={{ height: v > 0 ? `${Math.max((v / max) * 100, 1.5)}%` : 0 }} />)}
                    </div>
                ))}
            </div>
            <div className="mt-1.5 flex justify-between text-xs text-carbon-500">
                <span>{rows[0]?.name}</span>
                <span>{rows.at(-1)?.name}</span>
            </div>
            <div className="mt-3 text-body-sm">
                <button type="button" aria-expanded={table} onClick={() => setTable(!table)} className="inline-flex items-center gap-1 rounded text-xs font-medium text-carbon-500 hover:text-carbon-900"><ChevronRight size={13} aria-hidden className={cn('transition-transform', table ? 'rotate-90' : 'rtl:-scale-x-100')} />{tr('Show as a table', 'عرض كجدول')}</button>
                {table && <div className="relative mt-2 max-h-64 overflow-auto">
                    <table className="w-full text-start tabular-nums">
                        <caption className="sr-only">{title}</caption>
                        <thead><tr className="text-xs text-carbon-500"><td />{series.map((s) => <th key={s} scope="col" className="py-1 text-end font-medium">{s}</th>)}</tr></thead>
                        <tbody>{rows.map((r) => <tr key={r.name} className="border-t border-carbon-100"><th scope="row" className="py-1 text-start font-normal text-carbon-600">{r.name}</th>{r.values.map((v, i) => <td key={series[i]} className="py-1 text-end">{format(v)}</td>)}</tr>)}</tbody>
                    </table>
                </div>}
            </div>
        </figure>
    );
}

/** A public address of this workspace, to copy or open. */
export function ShareLink({ path }: { path: string }) {
    const { tr } = useWords();
    const [copied, setCopied] = useState(false);
    const url = `${window.location.origin}${path}`;
    return (
        <div className="flex items-center gap-2 rounded-lg border border-carbon-200 bg-carbon-50 p-1.5 ps-3">
            <a href={url} target="_blank" rel="noreferrer" dir="ltr" className="min-w-0 flex-1 truncate text-body-sm text-carbon-700 underline underline-offset-2">{url}</a>
            <Button
                type="button" size="sm" variant="secondary" aria-label={tr('Copy link', 'نسخ الرابط')}
                onClick={() => void navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
            >
                {copied ? <Tick size={14} /> : <Copy size={14} />}
            </Button>
        </div>
    );
}

/* ── Forms ────────────────────────────────────────────────────────────── */

export const inputClass = 'w-full min-w-0 rounded-lg border border-carbon-200 bg-card px-3 text-sm text-carbon-900 outline-none transition-colors placeholder:text-carbon-400 disabled:opacity-60';

export interface Field {
    name: string;
    label: Words;
    type?: 'text' | 'textarea' | 'number' | 'date' | 'time' | 'moment' | 'select' | 'switch' | 'email' | 'password' | 'tel' | 'url' | 'ref' | 'member' | 'custom';
    options?: readonly Option[];
    /** Section whose rows are offered. */
    from?: string;
    required?: boolean;
    hint?: Words;
    rows?: number;
    step?: string;
    /** Two of these share a line. */
    half?: boolean;
    /** Lines or a table: its window opens wide. */
    big?: boolean;
    /** Asked only when this is true for the other answers. */
    when?: (all: Row) => boolean;
    render?: (value: any, onChange: (value: unknown) => void, all: Row) => ReactNode; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export const localMoment = (iso: string): string => {
    const d = new Date(iso);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const toInput = (field: Field, value: unknown): unknown => {
    if (value === null || value === undefined) return field.type === 'switch' ? false : '';
    if (field.type === 'date') return String(value).slice(0, 10);
    if (field.type === 'moment') return localMoment(String(value));
    return value;
};
const toApi = (field: Field, value: unknown): unknown => {
    if (value === '' || value === undefined) return null;
    if (field.type === 'moment') return new Date(String(value)).toISOString();
    if (field.type === 'number') return Number(value);
    return value;
};

/** People of the workspace, or the rows of another section. */
export function Picker({ from, value, onChange, id, label, required, filter }: { from: string; value: string; onChange: (value: string, row?: Row) => void; id?: string; label?: string; required?: boolean; filter?: (row: Row) => boolean }) {
    const { tr } = useWords();
    const { data } = useApi<Row>(from === 'member' ? '/api/team' : `/api/records/${from}?all=1`);
    const rows: Row[] = from === 'member' ? (data?.members ?? []).filter((m: Row) => !m.disabled).map((m: Row) => m.user) : (data?.data ?? []);
    const shown = filter ? rows.filter((r) => filter(r) || r.id === value) : rows;
    return (
        <Select id={id} aria-label={label} required={required} value={value} onChange={(e) => onChange(e.target.value, rows.find((r) => r.id === e.target.value))} className={cn(inputClass, 'h-10')}>
            <option value="">{data ? tr('None', 'بدون') : tr('Loading…', 'جارٍ التحميل…')}</option>
            {/* Keeps the choice until the list arrives. */}
            {value && !rows.some((r) => r.id === value) && <option value={value}>…</option>}
            {shown.map((r) => <option key={r.id} value={r.id}>{r.name ?? r.title}{r.company ? ` · ${r.company}` : ''}</option>)}
        </Select>
    );
}

/** Short answers stand two in a row; what needs room, and whatever would leave a hole beside it, takes the row. */
function rowsOf(fields: Field[]): Set<string> {
    const alone = new Set<string>();
    const runs: { kind: string; half: boolean; names: string[] }[] = [];
    for (const f of fields) {
        const kind = f.type === 'textarea' || (f.type === 'custom' && !f.half) ? 'long' : f.type === 'switch' ? 'switch' : 'short';
        if (kind === 'long') alone.add(f.name);
        const half = kind === 'short' && Boolean(f.half);
        const last = runs.at(-1);
        if (last && last.kind === kind && last.half === half) last.names.push(f.name);
        else runs.push({ kind, half, names: [f.name] });
    }
    for (let i = 0; i < runs.length; i++) {
        const run = runs[i];
        if (run.kind === 'long' || run.names.length % 2 === 0) continue;
        const next = runs[i + 1];
        // The last of these and the first of those share a row.
        if (next?.kind === run.kind && next.names.length % 2) { i++; continue; }
        alone.add(run.half || run.kind === 'switch' ? run.names.at(-1)! : run.names[0]);
    }
    return alone;
}

/** How much room its window needs. */
const roomFor = (fields: Field[]): Look => {
    if (fields.some((f) => f.big)) return 'wide';
    const size = fields.reduce((sum, f) => sum + (f.type === 'textarea' || f.type === 'custom' ? 2 : f.type === 'switch' ? 0.5 : 1), 0);
    return size < 2 ? 'small' : size <= 3 ? 'form' : size <= 7 ? 'roomy' : 'wide';
};

export function FieldBox({ field, value, onChange, error, all = {}, full }: { /** Takes the whole row. Without it, what is not a half does. */ full?: boolean; field: Field; value: any; onChange: (value: unknown) => void; error?: string; all?: Row }) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const { say } = useWords();
    const row = full ?? (field.type === 'switch' || !field.half);
    const rows = Math.max(3, field.rows ?? 4);
    const id = useId();
    const label = say(field.label);
    const common = { id, required: field.required, 'aria-invalid': Boolean(error), 'aria-describedby': error || field.hint ? `${id}-note` : undefined };
    const note = (error || field.hint) && <p id={`${id}-note`} className={cn('text-pretty text-xs', error ? 'text-error' : 'text-carbon-500')}>{error || say(field.hint!)}</p>;
    if (field.type === 'switch') {
        return (
            <div className={cn('space-y-1', row && 'sm:col-span-2')}>
                <label htmlFor={id} className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-carbon-800">
                    <Check {...common} required={false} type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} className="shrink-0" />
                    {label}
                </label>
                {note}
            </div>
        );
    }
    let control: ReactNode;
    if (field.type === 'custom') control = field.render!(value, onChange, all);
    else if (field.type === 'select') control = <Select {...common} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10')}>{field.options!.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>;
    else if (field.type === 'ref' || field.type === 'member') control = <Picker id={id} from={field.type === 'member' ? 'member' : field.from!} required={field.required} value={value ?? ''} onChange={(v) => onChange(v)} />;
    else if (field.type === 'textarea') control = <TextArea {...common} dir="auto" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'py-2.5 leading-relaxed')} />;
    else {
        const type = field.type === 'moment' ? 'datetime-local' : (field.type ?? 'text');
        const latin = ['email', 'tel', 'url', 'password'].includes(type);
        const own = { ...common, value, onChange: (e: Changed) => onChange(e.target.value), className: cn(inputClass, 'h-10') };
        if (type === 'date' || type === 'time' || type === 'datetime-local') control = <DateInput {...own} type={type} />;
        else if (type === 'number') control = <NumberInput {...own} step={field.step ?? 'any'} />;
        else control = <input {...common} type={type} autoComplete={type === 'password' ? 'new-password' : undefined} dir={latin ? 'ltr' : type === 'text' ? 'auto' : undefined} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10', latin && 'rtl:text-right')} />;
    }
    return (
        <div className={cn('min-w-0 space-y-1.5', row && 'sm:col-span-2')}>
            {field.type === 'custom'
                ? <span className="block text-sm font-medium text-carbon-800">{label}</span>
                : <label htmlFor={id} className="block text-sm font-medium text-carbon-800">{label}{field.required && <span className="text-carbon-400" aria-hidden> *</span>}</label>}
            {control}
            {note}
        </div>
    );
}

/** Fields, their errors beside them, and one button. */
export function Form({ fields, initial = {}, submit, save, onDone, onCancel, keepEmpty = false, pack = false, children }: {
    fields: Field[]; initial?: Row; submit?: string; save: (data: Row) => Promise<unknown>; onDone?: (result: any) => void; onCancel?: () => void; // eslint-disable-line @typescript-eslint/no-explicit-any
    /** Send emptied fields as null. Without it they are left out. */
    keepEmpty?: boolean;
    /** In a window: no holes between the fields, and the buttons stay in sight. */
    pack?: boolean; children?: ReactNode;
}) {
    const { tr, lang } = useWords();
    const [values, setValues] = useState<Row>(() => Object.fromEntries(fields.map((f) => [f.name, toInput(f, initial[f.name] ?? (f.type === 'select' ? f.options![0][0] : undefined))])));
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const sending = useRef(false);
    const form = useRef<HTMLFormElement>(null);
    // What was typed in a window is not thrown away by one key: leaving it asks first.
    const touch = useModalStore((s) => s.touch);
    const asked = fields.filter((f) => !f.when || f.when(values));
    const alone = pack ? rowsOf(asked) : null;
    // Ready to write in, except on a phone, where the keyboard would cover the window.
    useEffect(() => {
        const first = pack && window.matchMedia('(pointer: fine)').matches ? form.current?.querySelector<HTMLInputElement>('.form-grid :is(input, textarea, button)') : null;
        if (first?.matches('textarea, input:not([role], [type="checkbox"], [type="radio"], [type="file"])') && !first.value) first.focus();
    }, [pack]);
    // Whoever stands at the button is taken to the first answer to change.
    useEffect(() => { if (Object.keys(errors).some((name) => name !== 'form')) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [errors]);
    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        // Enter held down sends the form again before the button is seen as disabled.
        if (sending.current) return;
        sending.current = true;
        setBusy(true);
        setErrors({});
        try {
            const data = Object.fromEntries(asked.map((f) => [f.name, toApi(f, values[f.name])] as const).filter(([, v]) => keepEmpty || v !== null));
            const saved = await save(data);
            onDone?.(saved);
        } catch (error) {
            const found = fieldErrors(error, lang);
            const shown = asked.some((f) => found[f.name]);
            setErrors(shown ? found : { form: messageOf(error, lang) });
        } finally {
            sending.current = false;
            setBusy(false);
        }
    };
    return (
        <form ref={form} onSubmit={(e) => void onSubmit(e)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.requestSubmit(); } }} className="space-y-5">
            <div className="form-grid grid grid-cols-1 gap-4 sm:grid-cols-2">
                {asked.map((f) => <FieldBox key={f.name} field={f} full={alone ? alone.has(f.name) : undefined} value={values[f.name]} all={values} error={errors[f.name]} onChange={(v) => { if (pack) touch(); setValues((s) => ({ ...s, [f.name]: v })); }} />)}
            </div>
            {children}
            {!pack && errors.form && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-body-sm text-error">{errors.form}</p>}
            <div className={cn('flex flex-wrap items-center justify-end gap-2', pack && 'form-foot')}>
                {pack && errors.form && <p role="alert" className="w-full rounded-lg bg-error-bg px-3 py-2 text-body-sm text-error">{errors.form}</p>}
                {pack && asked.some((f) => f.type === 'textarea' || f.big) && <span aria-hidden className="me-auto hidden items-center gap-1 text-xs text-carbon-500 sm:flex" dir="ltr"><kbd className="rounded border border-carbon-200 bg-carbon-50 px-1.5 py-0.5 font-sans">Ctrl</kbd>+<kbd className="rounded border border-carbon-200 bg-carbon-50 px-1.5 py-0.5 font-sans">Enter</kbd></span>}
                {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>{tr('Cancel', 'إلغاء')}</Button>}
                <Button type="submit" loading={busy}>{submit ?? tr('Save', 'حفظ')}</Button>
            </div>
        </form>
    );
}

function Confirm({ text, action, work, onDone }: { text: string; action: string; work: () => Promise<unknown>; onDone: () => void }) {
    const { tr, lang } = useWords();
    const close = useModalStore((s) => s.close);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const go = async () => {
        setBusy(true);
        try {
            await work();
            close();
            onDone();
        } catch (e) {
            setError(messageOf(e, lang));
            setBusy(false);
        }
    };
    return (
        <div className="space-y-5">
            <p dir="auto" className="text-pretty text-body-sm text-carbon-600">{text}</p>
            {error && <p role="alert" className="text-body-sm text-error">{error}</p>}
            <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={close} autoFocus>{tr('Cancel', 'إلغاء')}</Button>
                <Button variant="danger" loading={busy} onClick={() => void go()}>{action}</Button>
            </div>
        </div>
    );
}

/** Opens forms and questions in the window every page already has. */
export function useDialogs() {
    const { tr } = useWords();
    const { open, close, leave } = useModalStore();
    return {
        open, close,
        form: (title: string, props: Parameters<typeof Form>[0]) =>
            open(title, <Form pack {...props} onCancel={leave} onDone={(r) => { close(); props.onDone?.(r); }} />, roomFor(props.fields)),
        confirm: (title: string, text: string, action: string, work: () => Promise<unknown>, onDone: () => void) =>
            open(title, <Confirm text={text} action={action} work={work} onDone={onDone} />, 'ask'),
        remove: (what: string | (() => Promise<unknown>), label: string, onDone: () => void) => {
            const name = label || tr('this item', 'هذا العنصر');
            open(tr('Delete', 'حذف'), <Confirm text={tr(`Delete “${name}”? This cannot be undone.`, `هل تريد حذف «${name}»؟ لا يمكن التراجع عن ذلك.`)} action={tr('Delete', 'حذف')} work={() => (typeof what === 'string' ? axios.delete(what) : what())} onDone={onDone} />, 'ask');
        },
    };
}

/* ── Lists ────────────────────────────────────────────────────────────── */

export interface Column {
    key: string;
    label: Words;
    render?: (row: Row) => ReactNode;
    /** Numbers line up at the end. */
    end?: boolean;
}

interface ListProps {
    resource: string;
    /** Another address that answers the same way. */
    base?: string;
    /** The first column names the row. */
    columns: Column[];
    fields: Field[];
    add?: Words;
    empty: Words;
    filters?: { name: string; label: Words; options: readonly Option[] }[];
    /** Fixed filter, for example "job_id=…". */
    query?: string;
    defaults?: Row;
    write?: boolean;
    /** Other ways to add, change and delete, for lists that do it through an action. */
    save?: (body: Row, row?: Row) => Promise<unknown>;
    remove?: (row: Row) => Promise<unknown>;
    /** Asked only for a new row. */
    addFields?: Field[];
    canEdit?: (row: Row) => boolean;
    canDelete?: (row: Row) => boolean;
    onOpen?: (row: Row) => void;
    actions?: (row: Row, reload: () => void) => ReactNode;
    toolbar?: (reload: () => void) => ReactNode;
    onChanged?: () => void;
    /** Changes when the rows were changed from outside, so they are read again. */
    turn?: number;
    /** The same rows as a picture over the table: what is written on each, how they are drawn, and more for the panel of the one that is picked. */
    scene?: {
        id: string;
        label: Words;
        eyebrow?: Words;
        item: (row: Row) => Partial<Item>;
        draw: (all: { items: Item[]; rows: Row[]; picked?: string; onPick: (item: { id: string }) => void }) => ReactNode;
        more?: (row: Row, changed: () => void) => ReactNode;
        kpis?: ReactNode;
    };
}

const safeCell = (value: unknown): string => {
    const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    // A cell that starts like a formula would run in a spreadsheet.
    return `"${(/^[=+\-@\t\r]/.test(text) && !/^-?\d/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};

async function exportCsv(base: string, resource: string, params: string, fields: Field[], header: string[]): Promise<void> {
    const rows: Row[] = [];
    for (let page = 1, last = 1; page <= last && page <= 40; page++) {
        const { data } = await axios.get<Row>(`${base}/${resource}?all=1&page=${page}&${params}`);
        rows.push(...data.data);
        last = data.last_page;
    }
    saveCsv(resource, [header, ...rows.map((r) => fields.map((f) => (f.type === 'date' && r[f.name] ? String(r[f.name]).slice(0, 10) : r[f.name])))]);
}

export function saveCsv(name: string, lines: unknown[][]): void {
    const csv = lines.map((line) => line.map(safeCell).join(',')).join('\r\n');
    // The mark lets Excel read Arabic.
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Search, filters, add, change, delete, export: a table on wide screens and cards on phones. */
export function Records({ resource, base = '/api/records', columns, fields, add, empty, filters = [], query = '', defaults, write = true, save, remove, addFields, canEdit = () => true, canDelete = () => true, onOpen, actions, toolbar, onChanged, turn = 0, scene }: ListProps) {
    const { tr, say, isRtl } = useWords();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const [typed, setTyped] = useState('');
    const [q, setQ] = useState('');
    const [picked, setPicked] = useState<Record<string, string>>({});
    const [page, setPage] = useState(1);
    useEffect(() => {
        if (typed.trim() === q) return;
        const wait = setTimeout(() => { setQ(typed.trim()); setPage(1); }, 300);
        return () => clearTimeout(wait);
    }, [typed, q]);
    const paramsFor = (words: string) => [new URLSearchParams({ ...(words ? { q: words } : {}), ...Object.fromEntries(Object.entries(picked).filter(([, v]) => v)) }).toString(), query].filter(Boolean).join('&');
    const params = paramsFor(q);
    const url = `${base}/${resource}`;
    const { data, error, reload } = useApi<Row>(`${url}?page=${page}&${params}`);
    useEffect(() => { if (turn) reload(); }, [turn, reload]);
    // The last row of the last page was deleted: go back to a page that has rows.
    if (data && page > data.last_page) setPage(data.last_page);
    const changed = () => { reload(); onChanged?.(); };
    const rows: Row[] = data?.data ?? [];
    const name = (row: Row) => String(row.name ?? row.title ?? row.subject ?? row.company ?? (row.number ? `#${row.number}` : (row.category ?? row.author ?? row.caller_name ?? row.phone ?? '')));
    const edit = (row?: Row) =>
        dialogs.form(row ? tr('Edit', 'تعديل') : say(add ?? ['Add', 'إضافة']), {
            fields: row ? fields : (addFields ?? fields), initial: row ?? defaults, keepEmpty: Boolean(row),
            save: (body) => (save ? save(body, row) : row ? patch(`${url}/${row.id}`, body) : post(url, { ...defaults, ...body })),
            onDone: changed,
        });
    const open = (row: Row) => (onOpen ? onOpen(row) : write && fields.length && canEdit(row) ? edit(row) : undefined);
    const cell = (c: Column, row: Row) => (c.render ? c.render(row) : (row[c.key] ?? '—'));
    const title = (row: Row) => (
        onOpen || (write && fields.length && canEdit(row))
            ? <button type="button" onClick={() => open(row)} dir="auto" className="max-w-full rounded text-start font-medium text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{cell(columns[0], row)}</button>
            : <span dir="auto" className="font-medium text-carbon-900 [overflow-wrap:anywhere]">{cell(columns[0], row)}</span>
    );
    const buttons = (row: Row) => (
        <div className="flex flex-wrap items-center justify-end gap-1">
            {actions?.(row, changed)}
            {write && fields.length > 0 && onOpen && canEdit(row) && <Button variant="ghost" size="sm" className="px-2" aria-label={`${tr('Edit', 'تعديل')} ${name(row)}`} onClick={() => edit(row)}><Pencil size={15} /></Button>}
            {write && canDelete(row) && <Button variant="ghost" size="sm" className="px-2" aria-label={`${tr('Delete', 'حذف')} ${name(row)}`} onClick={() => dialogs.remove(remove ? () => remove(row) : `${url}/${row.id}`, name(row), changed)}><Trash2 size={15} /></Button>}
        </div>
    );
    const addButton = add && write && <Button onClick={() => edit()}><Plus size={16} />{say(add)}</Button>;
    const narrowed = Boolean(q || Object.values(picked).some(Boolean));
    const arrows = [<ChevronLeft key="b" size={16} />, <ChevronRight key="f" size={16} />];
    const items: Item[] = scene ? rows.map((row) => ({ id: row.id, title: name(row), onOpen: onOpen || (write && fields.length && canEdit(row)) ? () => open(row) : undefined, ...scene.item(row) })) : [];
    const [item, pick] = usePicked(items);
    const chosen = rows.find((r) => r.id === item?.id);

    const body = (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 basis-48">
                    <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" aria-hidden />
                    <input type="search" dir="auto" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tr('Search', 'بحث')} placeholder={tr('Search', 'بحث')} className={cn(inputClass, 'h-10 ps-9')} />
                </div>
                {filters.map((f) => (
                    <Select key={f.name} aria-label={say(f.label)} value={picked[f.name] ?? ''} onChange={(e) => { setPicked((s) => ({ ...s, [f.name]: e.target.value })); setPage(1); }} className={cn(inputClass, 'h-10 w-auto max-w-44')}>
                        <option value="">{say(f.label)}: {tr('all', 'الكل')}</option>
                        {f.options.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
                    </Select>
                ))}
                {fields.length > 0 && rows.length > 0 && (
                    <Button variant="secondary" loading={busy === 'csv'} aria-label={tr('Export as CSV', 'تصدير CSV')} title={tr('Export as CSV', 'تصدير CSV')} className="px-3" onClick={() => void run('csv', () => exportCsv(base, resource, paramsFor(typed.trim()), fields.filter((f) => f.type !== 'custom'), fields.filter((f) => f.type !== 'custom').map((f) => say(f.label))))}>
                        <Download size={16} />
                    </Button>
                )}
                {toolbar?.(changed)}
                {addButton}
            </div>

            {!data ? <Loading error={error} reload={reload} /> : !rows.length ? (
                <Empty text={narrowed ? tr('Nothing matches your search.', 'لا توجد نتائج مطابقة.') : say(empty)} action={!narrowed && addButton} />
            ) : (
                <>
                    <div className="relative hidden overflow-x-auto rounded-2xl border border-carbon-200 bg-card md:block">
                        <table className="w-full text-body-sm">
                            <thead>
                                <tr className="border-b border-carbon-100 text-xs text-carbon-500">
                                    {columns.map((c) => <th key={c.key} scope="col" className={cn('px-4 py-3 font-medium', c.end ? 'text-end' : 'text-start')}>{say(c.label)}</th>)}
                                    <th scope="col" className="px-4 py-3"><span className="sr-only">{tr('Actions', 'إجراءات')}</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row) => (
                                    <tr key={row.id} className="border-b border-carbon-100 last:border-0 hover:bg-carbon-50">
                                        {columns.map((c, i) => <td key={c.key} className={cn('px-4 py-3 text-carbon-600', i === 0 && 'max-w-xs', c.end && 'text-end tabular-nums')}>{i === 0 ? <div className="min-w-40">{title(row)}</div> : <div className={cn('max-w-xs break-words', c.end && 'ms-auto')}>{cell(c, row)}</div>}</td>)}
                                        <td className="px-2 py-2">{buttons(row)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <ul className="space-y-3 md:hidden">
                        {rows.map((row) => (
                            <li key={row.id} className="rounded-2xl border border-carbon-200 bg-card p-4">
                                <div className="text-body">{title(row)}</div>
                                <dl className="mt-3 space-y-1.5 text-body-sm">
                                    {columns.slice(1).map((c) => <div key={c.key} className="flex items-start justify-between gap-4"><dt className="shrink-0 text-carbon-500">{say(c.label)}</dt><dd className="min-w-0 text-end tabular-nums text-carbon-800 [overflow-wrap:anywhere]">{cell(c, row)}</dd></div>)}
                                </dl>
                                <div className="mt-3 border-t border-carbon-100 pt-2 empty:hidden">{buttons(row)}</div>
                            </li>
                        ))}
                    </ul>
                    {data.last_page > 1 && (
                        <nav aria-label={tr('Pages', 'الصفحات')} className="flex items-center justify-center gap-3 text-body-sm tabular-nums text-carbon-600">
                            <Button variant="secondary" size="sm" aria-label={tr('Previous page', 'الصفحة السابقة')} disabled={page <= 1} onClick={() => setPage(page - 1)}>{arrows[isRtl ? 1 : 0]}</Button>
                            {page} / {data.last_page}
                            <Button variant="secondary" size="sm" aria-label={tr('Next page', 'الصفحة التالية')} disabled={page >= data.last_page} onClick={() => setPage(page + 1)}>{arrows[isRtl ? 0 : 1]}</Button>
                        </nav>
                    )}
                </>
            )}
        </div>
    );
    if (!scene) return body;
    return (
        <Stage
            id={scene.id} label={say(scene.label)} kpis={scene.kpis} empty={rows.length ? undefined : <></>} list={body}
            scene={<>{scene.draw({ items, rows, picked: item?.id, onPick: pick })}{data && data.last_page > 1 && <p className="mt-3 text-center text-xs text-carbon-500">{tr(`The scene shows page ${page} of ${data.last_page}, as in the list below.`, `المشهد يعرض الصفحة ${page} من ${data.last_page} كما في القائمة بالأسفل.`)}</p>}</>}
            panel={<Details item={item} eyebrow={scene.eyebrow && say(scene.eyebrow)}>{chosen && scene.more?.(chosen, changed)}</Details>}
        />
    );
}
