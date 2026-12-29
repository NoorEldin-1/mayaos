'use client';

/** A form made of the fields the workspace chose, for a product, a service or a warehouse. */
import { FormEvent, ReactNode, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { useModalStore } from '@stores/useModalStore';
import { Row, useWords } from '../kit';
import { fieldErrors, messageOf } from '../messages';
import { collect, FieldInput, isAsked, startValues, useCheck, Values } from './fields';
import { Def, refusal, useCatalog } from './store';
import { GROUPS, useFieldWords } from './words';

export const useDefs = (entity: string): Def[] => useCatalog((s) => s.fields).filter((d) => d.entityType === entity);
/** The groups in the order people think, and any new one after them. */
export const groupsOf = (defs: Def[]): string[] => {
    const known = Object.keys(GROUPS).filter((g) => g !== 'custom');
    const used = [...new Set(defs.map((d) => d.group))];
    return [...known.filter((g) => used.includes(g)), ...used.filter((g) => !known.includes(g))];
};

export type Special = (props: { def: Def; value: any; set: (key: string, value: unknown) => void; error?: string; errors: Record<string, string>; values: Values }) => ReactNode; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Props {
    defs: Def[];
    record?: Row | null;
    /** Answered before the form opened; other fields may depend on it. */
    fixed?: Values;
    /** What was typed, kept while the kind of thing changes. */
    memory?: { current: Values };
    skip?: string[];
    /** Fields that are asked in a way of their own. */
    special?: Record<string, Special>;
    extra?: (values: Values, set: (key: string, value: unknown) => void, errors: Record<string, string>) => ReactNode;
    /** One more look before it is sent. */
    check?: (values: Values, asked: Def[]) => Record<string, string>;
    submit: string;
    blocked?: boolean;
    change?: (key: string, value: unknown) => unknown;
    save: (body: Row, values: Values) => Promise<unknown>;
    onDone: (result: any) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export function CatalogForm({ defs, record, fixed = {}, memory, skip = [], special = {}, extra, check, submit, blocked, change = (_, v) => v, save, onDone }: Props) {
    const { tr, lang } = useWords();
    const { label, group } = useFieldWords();
    const good = useCheck();
    const { leave, touch } = useModalStore();
    const [values, setValues] = useState<Values>(() => ({ ...startValues(defs, record), ...fixed, ...memory?.current }));
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [problem, setProblem] = useState('');
    const [busy, setBusy] = useState(false);
    const sending = useRef(false);
    const form = useRef<HTMLFormElement>(null);
    const asked = defs.filter((d) => !skip.includes(d.key) && isAsked(d, values)).sort((a, b) => a.order - b.order);
    const set = (key: string, value: unknown) => {
        touch();
        const kept = change(key, value);
        if (memory) memory.current = { ...memory.current, [key]: kept };
        setValues((s) => ({ ...s, [key]: kept }));
        setErrors((s) => ({ ...s, [key]: '' }));
    };
    const show = (found: Record<string, string>, text: string) => {
        setErrors(found);
        setProblem(text);
        // Whoever stands at the button is taken to the first answer to change.
        requestAnimationFrame(() => (form.current?.querySelector('[aria-invalid="true"]') as HTMLElement | null)?.focus());
    };
    const send = async (e: FormEvent) => {
        e.preventDefault();
        if (sending.current || blocked) return;
        const found = Object.fromEntries([...asked.map((d) => [d.key, good(d, values[d.key])]), ...Object.entries(check?.(values, asked) ?? {})].filter(([, text]) => text));
        if (Object.keys(found).length) {
            const names = Object.keys(found).map((k) => { const d = defs.find((x) => x.key === k); return d ? label(d) : k; });
            return show(found, `${tr('Look again at', 'راجع')}: ${names.join('، ')}`);
        }
        sending.current = true;
        setBusy(true);
        setProblem('');
        try {
            onDone(await save(collect(asked, values), values));
        } catch (error) {
            const why = messageOf(error, lang);
            const field = refusal(error).field as string | undefined;
            const code = refusal(error).reason_code;
            const at = field ?? (code === 'sku_duplicate' ? 'sku' : code === 'warehouse_code_duplicate' ? 'code' : code?.startsWith('bin_') ? 'binId' : undefined);
            show({ ...fieldErrors(error, lang), ...(at ? { [at]: why } : {}) }, why);
        } finally {
            sending.current = false;
            setBusy(false);
        }
    };
    return (
        <form ref={form} noValidate onSubmit={(e) => void send(e)} className="space-y-6">
            {groupsOf(asked).map((name) => (
                <fieldset key={name}>
                    <legend className="mb-3 text-xs font-semibold text-carbon-500">{group(name)}</legend>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {asked.filter((d) => d.group === name).map((d) => {
                            const Own = special[d.key];
                            return Own ? <div key={d.key} className="contents">{Own({ def: d, value: values[d.key], set, error: errors[d.key], errors, values })}</div> : <FieldInput key={d.key} def={d} value={values[d.key]} all={values} error={errors[d.key]} onChange={(v) => set(d.key, v)} />;
                        })}
                    </div>
                </fieldset>
            ))}
            {extra?.(values, set, errors)}
            {problem && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-body-sm text-red-800 dark:text-red-300">{problem}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
                <Button type="button" variant="ghost" onClick={leave}>{tr('Cancel', 'إلغاء')}</Button>
                <Button type="submit" loading={busy} disabled={blocked}>{submit}</Button>
            </div>
        </form>
    );
}
