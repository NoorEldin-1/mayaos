'use client';

/** One field of the catalog: how it is asked, what counts as a good answer, and how it is shown in a table. */
import axios from 'axios';
import { ImagePlus, Trash2, X } from 'lucide-react';
import { KeyboardEvent, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Field, FieldBox, inputClass, Row, useRun, useWords } from '../kit';
import { catalog, Def, useCatalog, useTree } from './store';
import { useFieldWords } from './words';

export type Values = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NUMBERS = ['number', 'decimal', 'currency'];

/** Asked for in this form: in use, not worked out by the server, and wanted by the other answers. */
export const isAsked = (d: Def, values: Values): boolean => d.visible && !d.readOnly && !d.deletedAt && (!d.showWhen || d.showWhen.equals.includes(String(values[d.showWhen.key] ?? '')));

export function startValues(defs: Def[], record?: Row | null): Values {
    return Object.fromEntries(defs.map((d) => {
        const held = record ? (d.tier === 'custom' ? record.customFields?.[d.key] : record[d.key]) : undefined;
        // A field that was never answered on this record starts empty; a new record starts with the usual answer.
        const value = held ?? (record ? null : d.defaultValue);
        if (d.type === 'boolean') return [d.key, Boolean(value)];
        if (d.type === 'multi_select' || d.type === 'tags') return [d.key, Array.isArray(value) ? value : []];
        if (d.type === 'date') return [d.key, value ? String(value).slice(0, 10) : ''];
        return [d.key, value === null || value === undefined ? '' : String(value)];
    }));
}

/** What is sent: the built-in answers at the top, the workspace's own under customFields. A field that is not on the screen is not sent at all. */
export function collect(defs: Def[], values: Values): Row {
    const customFields: Row = {};
    const top: Row = {};
    for (const d of defs) {
        const v = values[d.key];
        const value = d.type === 'boolean' || Array.isArray(v) ? v : v === '' || v === undefined ? null : NUMBERS.includes(d.type) ? Number(v) : v;
        (d.tier === 'custom' ? customFields : top)[d.key] = value;
    }
    return { ...top, customFields };
}

/** Says what is wrong with one answer, or nothing. */
export function useCheck() {
    const { tr } = useWords();
    const { label } = useFieldWords();
    return (d: Def, value: unknown): string => {
        const name = label(d);
        const rule = d.validation ?? {};
        const list = Array.isArray(value) ? value : null;
        const text = list ? '' : String(value ?? '').trim();
        if (list ? !list.length : !text) return d.required && d.type !== 'boolean' ? tr(`${name} is required.`, `${name}: هذا الحقل مطلوب.`) : '';
        if (list) {
            if (rule.minSelected && list.length < rule.minSelected) return tr(`Choose at least ${rule.minSelected}.`, `اختر ${rule.minSelected} على الأقل.`);
            if (rule.maxSelected && list.length > rule.maxSelected) return tr(`Choose at most ${rule.maxSelected}.`, `اختر ${rule.maxSelected} على الأكثر.`);
            return '';
        }
        if (NUMBERS.includes(d.type)) {
            const n = Number(text);
            const min = rule.min ?? (d.tier === 'custom' ? undefined : 0);
            if (!Number.isFinite(n)) return tr('Write a number.', 'اكتب رقمًا.');
            if ((rule.integer || d.type === 'number') && !Number.isInteger(n)) return tr('Write a whole number.', 'اكتب رقمًا صحيحًا بلا كسور.');
            if (min !== undefined && n < min) return tr(`Write ${min} or more.`, `اكتب ${min} أو أكثر.`);
            if (rule.max !== undefined && n > rule.max) return tr(`Write ${rule.max} or less.`, `اكتب ${rule.max} أو أقل.`);
            return '';
        }
        if (d.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) return tr('Write a full email address.', 'اكتب بريدًا إلكترونيًا كاملًا.');
        if (d.type === 'url') {
            const schemes: string[] = rule.allowedSchemes ?? ['https', 'http'];
            if (!URL.canParse(text) || !schemes.includes(new URL(text).protocol.slice(0, -1))) return tr(`The link starts with ${schemes[0]}://`, `الرابط يبدأ بـ ${schemes[0]}://`);
        }
        if (d.type === 'date') {
            if (rule.minDate && text < rule.minDate) return tr(`Not before ${rule.minDate}.`, `ليس قبل ${rule.minDate}.`);
            if (rule.maxDate && text > rule.maxDate) return tr(`Not after ${rule.maxDate}.`, `ليس بعد ${rule.maxDate}.`);
        }
        if (rule.minLength && text.length < rule.minLength) return tr(`Write at least ${rule.minLength} characters.`, `اكتب ${rule.minLength} حرف على الأقل.`);
        if (rule.maxLength && text.length > rule.maxLength) return tr(`Write at most ${rule.maxLength} characters.`, `اكتب ${rule.maxLength} حرف على الأكثر.`);
        if (rule.pattern) {
            try {
                if (!new RegExp(rule.pattern, 'u').test(text)) return tr('This is not written the expected way.', 'الصيغة غير مطابقة للمطلوب.');
            } catch { /* A rule nobody can read refuses nobody. */ }
        }
        return '';
    };
}

/* ── Controls ─────────────────────────────────────────────────────────── */

export const Chip = ({ children, onRemove, label }: { children: React.ReactNode; onRemove?: () => void; label?: string }) => (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-carbon-100 px-2.5 py-1 text-xs font-medium text-carbon-800">
        <span dir="auto" className="min-w-0 truncate">{children}</span>
        {onRemove && <button type="button" aria-label={label} onClick={onRemove} className="rounded-full text-carbon-500 hover:text-carbon-900"><X size={12} /></button>}
    </span>
);

/** One place in the tree: search it, or walk it. A category with others inside can be chosen too. */
export function CategoryPicker({ value, onChange, label }: { value: string; onChange: (id: string) => void; label: string }) {
    const { tr, num } = useWords();
    const tree = useTree();
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const words = q.trim().toLowerCase();
    const shown = words ? tree.flat.filter((c) => tree.pathLabel(c.id).toLowerCase().includes(words)) : tree.flat;
    const choose = (id: string) => { onChange(id); setOpen(false); setQ(''); };
    const line = 'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-carbon-50';
    return (
        <div>
            <div className="flex gap-2">
                <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)} className={cn(inputClass, 'flex h-10 items-center text-start')}>
                    <span dir="auto" className={cn('truncate', !value && 'text-carbon-400')}>{tree.pathLabel(value) || tr('Uncategorised', 'بلا تصنيف')}</span>
                </button>
                {value && <Button type="button" variant="ghost" className="px-2.5" aria-label={tr('Clear category', 'إزالة التصنيف')} onClick={() => choose('')}><X size={16} /></Button>}
            </div>
            {open && (
                <div className="mt-2 rounded-lg border border-carbon-200 p-2">
                    {!tree.flat.length ? <p className="p-1 text-xs text-carbon-500">{tr('No categories yet. An admin adds them in Settings.', 'لا توجد تصنيفات بعد. يضيفها المسؤول من الإعدادات.')}</p> : (
                        <>
                            <input type="search" autoFocus dir="auto" aria-label={tr('Search categories', 'بحث في التصنيفات')} placeholder={tr('Search categories', 'بحث في التصنيفات')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), shown[0] && words && choose(shown[0].id))} className={cn(inputClass, 'h-9')} />
                            <ul className="mt-2 max-h-52 overflow-y-auto">
                                <li><button type="button" className={cn(line, 'text-carbon-500')} onClick={() => choose('')}>{tr('Uncategorised', 'بلا تصنيف')}</button></li>
                                {shown.map((c) => (
                                    <li key={c.id}>
                                        <button type="button" aria-current={c.id === value ? 'true' : undefined} className={cn(line, c.id === value && 'bg-carbon-100 font-semibold')} style={words ? undefined : { paddingInlineStart: 8 + (c.depth - 1) * 18 }} onClick={() => choose(c.id)}>
                                            <span dir="auto" className="min-w-0 truncate">{words ? tree.pathLabel(c.id) : tree.label(c.id)}</span>
                                            <span className="shrink-0 text-xs tabular-nums text-carbon-400">{num(tree.total(c.id))}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            {!shown.length && <p className="p-1 text-xs text-carbon-500">{tr('No category has this name.', 'لا يوجد تصنيف بهذا الاسم.')}</p>}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

/** Several tags, and a new one when none fits. It is made at once, not when the product is saved. */
export function TagInput({ value, onChange, label }: { value: string[]; onChange: (ids: string[]) => void; label: string }) {
    const { tr, num } = useWords();
    const { tags, load, options } = useCatalog();
    const { busy, run } = useRun();
    const [q, setQ] = useState('');
    const [open, setOpen] = useState(false);
    const max: number = options.limits?.recordTags ?? 20;
    const full = value.length >= max;
    const words = q.trim().toLowerCase();
    const found = tags.filter((t) => !value.includes(t.id) && t.name.toLowerCase().includes(words)).slice(0, 8);
    const isNew = Boolean(words) && !tags.some((t) => t.name.toLowerCase() === words);
    const add = (id: string) => { onChange([...value, id]); setQ(''); };
    const create = async () => {
        const made = await run('tag', () => catalog('tag.create', { name: q.trim() }));
        if (!made) return;
        await load('tags');
        add(made.tag.id);
    };
    const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            // The nearest tag wins over a new one, so nobody makes a second spelling by typing fast.
            if (words && found.length) add(found[0].id);
            else if (isNew && !busy) void create();
        } else if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1));
        else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
    };
    return (
        <div onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
            <div className={cn(inputClass, 'flex min-h-10 flex-wrap items-center gap-1.5 py-1.5 focus-within:border-carbon-400')}>
                {value.map((id) => { const name = tags.find((t) => t.id === id)?.name ?? '…'; return <Chip key={id} label={`${tr('Remove tag', 'إزالة وسم')} ${name}`} onRemove={() => onChange(value.filter((v) => v !== id))}>{name}</Chip>; })}
                {!full && <input aria-label={label} dir="auto" value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown={onKey} placeholder={value.length ? '' : tr('Type a tag', 'اكتب وسمًا')} className="min-w-24 flex-1 bg-transparent text-sm outline-none placeholder:text-carbon-400" />}
            </div>
            {full && <p className="mt-1 text-xs text-carbon-500">{tr(`Up to ${max} tags for one record.`, `${max} وسمًا على الأكثر للسجل الواحد.`)}</p>}
            {open && !full && (found.length > 0 || isNew) && (
                <ul className="mt-1 max-h-52 overflow-y-auto rounded-lg border border-carbon-200 p-1">
                    {found.map((t) => <li key={t.id}><button type="button" onClick={() => add(t.id)} className="flex w-full justify-between gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-carbon-50"><span dir="auto" className="min-w-0 truncate">{t.name}</span><span className="text-xs tabular-nums text-carbon-400">{num(t.usageCount)}</span></button></li>)}
                    {isNew && <li><button type="button" disabled={busy === 'tag'} onClick={() => void create()} className="w-full rounded-md px-2 py-1.5 text-start text-sm font-medium hover:bg-carbon-50"><bdi>{tr(`Create “${q.trim()}”`, `إنشاء «${q.trim()}»`)}</bdi></button></li>}
                </ul>
            )}
        </div>
    );
}

export function PhotoInput({ value, onChange, label }: { value: string; onChange: (url: string) => void; label: string }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const send = async (file?: File) => {
        if (!file) return;
        const body = new FormData();
        body.append('file', file);
        const saved = await run('photo', () => axios.post<Row>('/api/catalog/media', body).then((r) => r.data));
        if (saved) onChange(saved.url);
    };
    return (
        <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {value ? <img src={value} alt="" className="size-16 shrink-0 rounded-lg border border-carbon-200 object-cover" /> : <span className="flex size-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-carbon-300 text-carbon-400"><ImagePlus size={18} /></span>}
            <div className="min-w-0 space-y-1.5">
                <label className={cn('inline-flex h-8 cursor-pointer items-center rounded-lg border border-carbon-200 bg-card px-3 text-xs font-semibold text-carbon-900 focus-within:ring-2 focus-within:ring-ring/30 hover:bg-carbon-50', busy && 'pointer-events-none opacity-50')}>
                    {busy ? tr('Uploading…', 'جارٍ الرفع…') : value ? tr('Change the photo', 'تغيير الصورة') : tr('Upload a photo', 'رفع صورة')}
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" aria-label={label} className="sr-only" onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                {value && <Button type="button" size="sm" variant="ghost" className="ms-1" onClick={() => onChange('')}><Trash2 size={14} />{tr('Remove', 'إزالة')}</Button>}
                <p className="text-xs text-carbon-500">{tr('JPG, PNG, WebP or GIF, up to 5 MB.', 'JPG أو PNG أو WebP أو GIF حتى 5 ميجابايت.')}</p>
            </div>
        </div>
    );
}

export function FieldInput({ def, value, onChange, error, all }: { def: Def; value: any; onChange: (v: unknown) => void; error?: string; all: Values }) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const { tr } = useWords();
    const { label, help, choice } = useFieldWords();
    const { options } = useCatalog();
    const name = label(def);
    const hint = help(def);
    const base = { name: def.key, label: [name, name] as const, required: def.required, ...(hint ? { hint: [hint, hint] as const } : {}) };
    const box = (field: Partial<Field>) => <FieldBox field={{ ...base, ...field }} value={value} onChange={onChange} error={error} all={all} />;
    if (def.type === 'boolean') return box({ type: 'switch' });
    if (def.type === 'textarea') return box({ type: 'textarea', rows: 3 });
    if (NUMBERS.includes(def.type)) return box({ type: 'number', half: true, step: def.type === 'number' || def.validation?.integer ? '1' : 'any' });
    if (def.type === 'select' || def.type === 'reference') {
        const list = def.type === 'reference'
            ? (def.optionSource === 'employees' ? (options.employees ?? []) : (options.warehouses ?? [])).map((r: Row) => [r.id, r.code ? `${r.code} · ${r.name}` : r.name])
            // A choice that was put away stays for whoever already has it.
            : (def.options ?? []).filter((o) => !o.archived || o.value === value).map((o) => [o.value, choice(def, o.value)]);
        const none = def.required || def.defaultValue !== null || (def.tier === 'system' && list.length) ? [] : [['', tr('None', 'بدون')]];
        const gone = value && !list.some(([v]: string[]) => v === value) ? [[value, '…']] : [];
        const start = value === '' && !none.length ? [['', tr('Choose', 'اختر')]] : [];
        return box({ type: 'select', half: true, options: [...start, ...none, ...gone, ...list].map(([v, text]) => [v, [text, text]] as const) });
    }
    if (def.type === 'multi_select') {
        const picked: string[] = value ?? [];
        return box({ type: 'custom', render: () => (
            <div className="flex flex-wrap gap-2" role="group" aria-label={name}>
                {(def.options ?? []).filter((o) => !o.archived || picked.includes(o.value)).map((o) => (
                    <button key={o.value} type="button" aria-pressed={picked.includes(o.value)} onClick={() => onChange(picked.includes(o.value) ? picked.filter((v) => v !== o.value) : [...picked, o.value])} className={cn('rounded-full border px-3 py-1 text-sm', picked.includes(o.value) ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 text-carbon-700 hover:bg-carbon-50')}>{choice(def, o.value)}</button>
                ))}
            </div>
        ) });
    }
    if (def.type === 'category') return box({ type: 'custom', render: () => <CategoryPicker value={value} onChange={onChange} label={name} /> });
    if (def.type === 'tags') return box({ type: 'custom', render: () => <TagInput value={value} onChange={onChange} label={name} /> });
    if (def.type === 'image') return box({ type: 'custom', render: () => <PhotoInput value={value} onChange={onChange} label={name} /> });
    return box({ type: def.type === 'date' || def.type === 'email' || def.type === 'url' ? def.type : 'text', half: def.key !== 'name' });
}

/** The value of a field in a table. */
export function FieldCell({ def, row, currency }: { def: Def; row: Row; currency: string }) {
    const { tr, money, num, day } = useWords();
    const { choice } = useFieldWords();
    const { tags, options } = useCatalog();
    const tree = useTree();
    const v = def.tier === 'custom' ? row.customFields?.[def.key] : row[def.key];
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return <span className="text-carbon-400">—</span>;
    if (def.type === 'boolean') return <>{v ? tr('Yes', 'نعم') : tr('No', 'لا')}</>;
    if (def.type === 'currency') return <span className="tabular-nums">{money(v, currency)}</span>;
    if (def.type === 'number' || def.type === 'decimal') return <span className="tabular-nums">{num(v, 6)}</span>;
    if (def.type === 'date') return <>{day(v)}</>;
    if (def.type === 'select') return <span dir="auto">{choice(def, v)}</span>;
    if (def.type === 'multi_select') return <span dir="auto">{v.map((o: string) => choice(def, o)).join('، ')}</span>;
    if (def.type === 'category') return <span dir="auto">{tree.pathLabel(v) || '—'}</span>;
    if (def.type === 'tags') return <span className="flex flex-wrap gap-1">{v.map((id: string) => tags.find((t) => t.id === id)).filter(Boolean).slice(0, 3).map((t: Row) => <Chip key={t.id}>{t.name}</Chip>)}{v.length > 3 && <span className="text-xs text-carbon-500">+{v.length - 3}</span>}</span>;
    if (def.type === 'url') return <a href={v} target="_blank" rel="noreferrer" dir="ltr" className="underline underline-offset-2">{String(v).replace(/^https?:\/\//, '').slice(0, 40)}</a>;
    if (def.type === 'email') return <a href={`mailto:${v}`} dir="ltr" className="underline underline-offset-2">{v}</a>;
    if (def.type === 'reference') return <span dir="auto">{(def.optionSource === 'employees' ? options.employees : options.warehouses)?.find((r: Row) => r.id === v)?.name ?? '—'}</span>;
    return <span dir="auto" className="line-clamp-2">{String(v)}</span>;
}
