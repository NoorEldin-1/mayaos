'use client';

import { Check, ColorInput, Select, TextArea } from '@components/Controls';
import { Check as Tick, Sparkles, Upload } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, post, useRun, useWords, type Row } from '../kit';
import { readCsv } from '../csv';
import type { Answers, Choice, Question } from './data';

type Change = (value: unknown) => void;
const card = 'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-start text-body-sm transition-colors focus-within:ring-2 focus-within:ring-ring/30';
const on = 'border-carbon-900 bg-carbon-50 text-carbon-900';
const off = 'border-carbon-200 bg-card text-carbon-700 hover:border-carbon-300';

/** One answer of a few: cards. Of many: a list. */
function One({ options, value, onChange, name, labelled }: { options: Choice[]; value: unknown; onChange: Change; name: string; labelled: string }) {
    const { say, tr } = useWords();
    if (options.length > 6) {
        return (
            <Select id={name} aria-labelledby={labelled} value={String(value ?? '')} onChange={(e) => onChange(e.target.value || null)} className={cn(inputClass, 'h-10')}>
                <option value="">{tr('Choose…', 'اختر…')}</option>
                {options.map((o) => <option key={o.value} value={o.value}>{say(o.label)}</option>)}
            </Select>
        );
    }
    return (
        <div role="radiogroup" aria-labelledby={labelled} className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            {options.map((o) => (
                <label key={o.value} className={cn(card, value === o.value ? on : off)}>
                    <Check type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="mt-0.5 shrink-0" />
                    <span className="min-w-0"><span dir="auto" className="block font-medium">{say(o.label)}</span>{o.hint && <span dir="auto" className="block text-xs text-carbon-500">{say(o.hint)}</span>}</span>
                </label>
            ))}
        </div>
    );
}

/** The order of the answers is the order in which they were pressed. */
function Many({ options, value, onChange, labelled, max }: { options: Choice[]; value: unknown; onChange: Change; labelled: string; max?: number }) {
    const { say } = useWords();
    const chosen = Array.isArray(value) ? (value as string[]) : [];
    const full = max !== undefined && chosen.length >= max;
    return (
        <div role="group" aria-labelledby={labelled} className="flex flex-wrap gap-2">
            {options.map((o) => {
                const active = chosen.includes(o.value);
                return (
                    <button
                        key={o.value} type="button" aria-pressed={active} disabled={full && !active} title={o.hint && say(o.hint)} onClick={() => onChange(active ? chosen.filter((v) => v !== o.value) : [...chosen, o.value])}
                        className={cn('inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-start text-body-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-40', active ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : off)}
                    >
                        {active && <Tick size={14} aria-hidden />}<span dir="auto">{say(o.label)}</span>
                    </button>
                );
            })}
        </div>
    );
}

function Scale({ q, value, onChange, labelled }: { q: Question; value: unknown; onChange: Change; labelled: string }) {
    const { say } = useWords();
    const { min, max, left, right } = q.scale!;
    return (
        <div className="max-w-xl">
            <div role="radiogroup" aria-labelledby={labelled} className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
                {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => (
                    <label key={n} className={cn('flex h-10 cursor-pointer items-center justify-center rounded-lg border text-body-sm font-medium tabular-nums transition-colors focus-within:ring-2 focus-within:ring-ring/30', value === n ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : off)}>
                        <Check type="radio" name={`${labelled}-scale`} checked={value === n} onChange={() => onChange(n)} className="sr-only" />{n}
                    </label>
                ))}
            </div>
            <div className="mt-1.5 flex justify-between gap-4 text-xs text-carbon-500"><span dir="auto">{left && say(left)}</span><span dir="auto" className="text-end">{right && say(right)}</span></div>
        </div>
    );
}

const COLORS = [['primary', 'Main', 'أساسي'], ['secondary', 'Second', 'ثانوي'], ['accent', 'Accent', 'مميز']] as const;
function Colors({ value, onChange }: { value: unknown; onChange: Change }) {
    const { tr } = useWords();
    const now = { primary: '', secondary: '', accent: '', notes: '', ...((value as Record<string, string> | null) ?? {}) };
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
                {COLORS.map(([key, en, ar]) => (
                    <label key={key} className={cn(card, 'items-center', off)}>
                        <ColorInput value={now[key] || '#cccccc'} onChange={(e) => onChange({ ...now, [key]: e.target.value })} aria-label={tr(`${en} colour`, `اللون ال${ar}`)} className="size-7 cursor-pointer rounded border-0 bg-transparent p-0" />
                        <span>{tr(en, ar)}<span dir="ltr" className="block font-mono text-xs text-carbon-500">{now[key] || tr('not set', 'غير محدد')}</span></span>
                    </label>
                ))}
            </div>
            <input value={now.notes ?? ''} onChange={(e) => onChange({ ...now, notes: e.target.value })} dir="auto" aria-label={tr('Notes on the colours', 'ملاحظات على الألوان')} placeholder={tr('Notes on the colours', 'ملاحظات على الألوان')} className={cn(inputClass, 'h-10')} />
        </div>
    );
}

function Several({ q, value, onChange, id }: { q: Question; value: unknown; onChange: Change; id: string }) {
    const { say } = useWords();
    const now = (value as Answers | null) ?? {};
    return (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {q.fields!.map((f) => {
                const label = `${id}-${f.key}`;
                const set = (v: unknown) => onChange({ ...now, [f.key]: v });
                return (
                    <div key={f.key} className={cn('min-w-0 space-y-1.5', f.type === 'multi_select' && 'sm:col-span-2')}>
                        <span id={label} dir="auto" className="block text-xs font-medium text-carbon-600">{say(f.label)}</span>
                        {f.type === 'multi_select' && f.options ? <Many options={f.options} value={now[f.key]} onChange={set} labelled={label} />
                            : f.type === 'select' && f.options ? <One options={f.options} value={now[f.key]} onChange={set} name={`${label}-in`} labelled={label} />
                            : <input value={String(now[f.key] ?? '')} onChange={(e) => set(e.target.value)} dir="auto" aria-labelledby={label} placeholder={f.placeholder} className={cn(inputClass, 'h-10')} />}
                    </div>
                );
            })}
        </div>
    );
}

/** The customers are brought in at once: a file kept for later would only be forgotten. */
function Contacts({ value, onChange, labelled }: { value: unknown; onChange: Change; labelled: string }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const load = async (file?: File) => {
        const r = file && (await run('csv', async () => post<Row>('/api/sales/import', { csv: await readCsv(file) })));
        if (r) onChange(tr(`${r.imported} added, ${r.repeated} already here, ${r.skipped} skipped.`, `أُضيف ${r.imported}، و${r.repeated} موجود من قبل، وتم تخطي ${r.skipped}.`));
    };
    return (
        <div className="space-y-2">
            <label className={cn(card, 'w-fit items-center font-medium', off, busy && 'pointer-events-none opacity-50')}>
                <Upload size={16} aria-hidden />{tr('Choose a CSV file', 'اختر ملف CSV')}
                <input type="file" accept=".csv,text/csv" aria-labelledby={labelled} className="sr-only" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {typeof value === 'string' && value && <p role="status" className="text-body-sm text-carbon-600">{value}</p>}
        </div>
    );
}

export function QuestionField({ q, value, onChange, onEnhance }: { q: Question; value: unknown; onChange: Change; onEnhance?: () => Promise<void> }) {
    const { say, tr } = useWords();
    const id = useId();
    const [better, setBetter] = useState(false);
    const label = `${id}-label`;
    const input = `${id}-in`;
    const words = { 'aria-labelledby': label, id: input, dir: 'auto' as const, placeholder: q.placeholder && say(q.placeholder), value: String(value ?? ''), required: q.required };
    let control: ReactNode;
    if (q.type === 'single_select') control = <One options={q.options!} value={value} onChange={onChange} name={input} labelled={label} />;
    else if (q.type === 'multi_select') control = <Many options={q.options!} value={value} onChange={onChange} labelled={label} max={q.max} />;
    else if (q.type === 'yes_no') control = <One options={[{ value: 'yes', label: ['Yes', 'نعم'] }, { value: 'no', label: ['No', 'لا'] }]} value={value === true ? 'yes' : value === false ? 'no' : null} onChange={(v) => onChange(v === 'yes')} name={input} labelled={label} />;
    else if (q.type === 'scale') control = <Scale q={q} value={value} onChange={onChange} labelled={label} />;
    else if (q.type === 'color_picker') control = <Colors value={value} onChange={onChange} />;
    else if (q.type === 'multi_field') control = <Several q={q} value={value} onChange={onChange} id={id} />;
    else if (q.type === 'contacts') control = <Contacts value={value} onChange={onChange} labelled={label} />;
    else if (q.type === 'textarea') control = <TextArea {...words} rows={3} maxLength={4000} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'py-2 leading-relaxed')} />;
    else control = <input {...words} type={q.type === 'url' ? 'url' : 'text'} dir={q.type === 'url' ? 'ltr' : 'auto'} maxLength={500} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10', q.type === 'url' && 'rtl:text-right')} />;
    // One box says its own name. A group around it would only say it twice.
    const single = ['text', 'textarea', 'url'].includes(q.type) || (q.type === 'single_select' && q.options!.length > 6);
    const improve = async () => {
        setBetter(true);
        try { await onEnhance!(); } finally { setBetter(false); }
    };
    return (
        <div data-question={q.id} role={single ? undefined : 'group'} aria-labelledby={single ? undefined : label} className={cn('min-w-0 space-y-2', q.wide && 'sm:col-span-2')}>
            <div className="flex items-end justify-between gap-3">
                <p id={label} dir="auto" className="text-pretty text-sm font-medium text-carbon-800">{say(q.label)}{q.required && <span className="text-carbon-400" aria-hidden> *</span>}</p>
                {q.enhance && onEnhance && <Button type="button" size="sm" variant="secondary" loading={better} disabled={!String(value ?? '').trim()} onClick={() => void improve()}>{!better && <Sparkles size={14} />}{tr('Improve', 'تحسين')}</Button>}
            </div>
            {q.hint && <p className="text-pretty text-xs text-carbon-500">{say(q.hint)}</p>}
            {control}
        </div>
    );
}

export function Questions({ questions, answers, onChange, onEnhance }: { questions: Question[]; answers: Answers; onChange: (id: string, value: unknown) => void; onEnhance?: (id: string) => Promise<void> }) {
    return (
        <div className="grid grid-cols-1 gap-x-5 gap-y-6 sm:grid-cols-2">
            {questions.map((q) => <QuestionField key={q.id} q={q} value={answers[q.id]} onChange={(v) => onChange(q.id, v)} onEnhance={onEnhance && (() => onEnhance(q.id))} />)}
        </div>
    );
}
