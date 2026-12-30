'use client';

/** What every catalog screen reads: the lists to choose from, and the fields this workspace uses. Windows open outside the page, so it lives beside it. */
import axios from 'axios';
import { create } from 'zustand';
import { post, Row, useWords } from '../kit';

export const catalog = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/catalog/run', { action, input });
export const places = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/warehouse/run', { action, input });
export const orders = <T = Row,>(action: string, input: object = {}) => post<T>('/api/app/orders/run', { action, input });
export const runner = (action: string) => (action.startsWith('warehouse.') || !action.includes('.') ? places : /^(order|procedure)\./.test(action) ? orders : catalog);
/** Why the server said no: its code, and the numbers that came with it. */
export const refusal = (e: unknown): Row => (axios.isAxiosError(e) ? ((e.response?.data as Row | undefined) ?? {}) : {});

export interface Text { en: string; ar: string }
export interface Choice { value: string; label: Text; archived: boolean }
export interface Def {
    id: string; entityType: string; key: string; tier: 'system' | 'core' | 'custom'; type: string; label: Text; helpText: Text | null; required: boolean; defaultValue: unknown;
    options: Choice[] | null; validation: Row | null; optionSource: string | null; group: string; order: number; visible: boolean; showInTable: boolean; isFilterable: boolean; isSearchable: boolean;
    readOnly: boolean; showWhen: { key: string; equals: string[] } | null; linkedWith: string[]; isVariantAxis: boolean; knowledgeIndexed: boolean; deletedAt: string | null;
}

const PARTS = {
    options: () => axios.get<Row>('/api/catalog/options').then((r) => r.data),
    fields: () => catalog('fields.list').then((r) => r.items),
    categories: () => catalog('category.list').then((r) => r.items),
    tags: () => catalog('tag.list').then((r) => r.items),
    additions: () => catalog('addition.list').then((r) => r.items),
};
export type Part = keyof typeof PARTS;
interface Catalog {
    options: Row; fields: Def[]; categories: Row[]; tags: Row[]; additions: Row[];
    ready: boolean; error: unknown;
    /** Reads these parts again; all of them without a name. */
    load: (...parts: Part[]) => Promise<void>;
}
export const useCatalog = create<Catalog>((set) => ({
    options: {}, fields: [], categories: [], tags: [], additions: [], ready: false, error: null,
    load: async (...parts) => {
        const all = !parts.length;
        const wanted = all ? (Object.keys(PARTS) as Part[]) : parts;
        try {
            const found = await Promise.all(wanted.map(async (p) => [p, await PARTS[p]()] as const));
            set({ ...(Object.fromEntries(found) as Partial<Catalog>), ...(all ? { ready: true, error: null } : {}) });
        } catch (error) {
            // What was read before stays on the screen.
            if (all) set({ error });
        }
    },
}));

/** The categories as a tree, with the names in the language of the reader. */
export function useTree() {
    const { lang } = useWords();
    const flat = useCatalog((s) => s.categories);
    const byId = new Map(flat.map((c) => [c.id as string, c]));
    const label = (id: string | null | undefined): string => {
        const name = id ? byId.get(id)?.name : null;
        return name ? (lang === 'ar' ? name.ar || name.en : name.en || name.ar) : '';
    };
    const path = (id: string | null | undefined): string[] => {
        const out: string[] = [];
        for (let at = id ? byId.get(id) : undefined; at && out.length < 10; at = at.parentId ? byId.get(at.parentId) : undefined) out.unshift(at.id);
        return out;
    };
    const children = (id: string | null) => flat.filter((c) => c.parentId === id);
    const under = (id: string): string[] => children(id).flatMap((c) => [c.id, ...under(c.id)]);
    return {
        flat, byId, label, path, children, under,
        pathLabel: (id: string | null | undefined) => path(id).map(label).join(' › '),
        /** For files: always the first language, so the file reads back the same for everybody. */
        filePath: (id: string | null | undefined) => path(id).map((c) => byId.get(c)?.name.en || byId.get(c)?.name.ar).join(' › '),
        total: (id: string): number => [id, ...under(id)].reduce((s, c) => s + (byId.get(c)?.productCount ?? 0), 0),
    };
}

export interface Outcome { done: string[]; failed: { id: string; reason: string }[] }
/** One after the other, so one refusal does not stop the rest. */
export async function each(ids: string[], work: (id: string) => Promise<unknown>, reason: (e: unknown) => string): Promise<Outcome> {
    const out: Outcome = { done: [], failed: [] };
    for (const id of ids) {
        try {
            await work(id);
            out.done.push(id);
        } catch (e) {
            out.failed.push({ id, reason: reason(e) });
        }
    }
    return out;
}
