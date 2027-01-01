'use client';

/** The list of products, of services and of warehouses: one way to search, filter, sort, choose, change and export. */
import { Check, Select } from '@components/Controls';
import { ArrowDownUp, Download, Plus, Search, SlidersHorizontal, Upload } from 'lucide-react';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { Details, type Item as Thing, Stage, usePicked, Wall } from '@components/Scene';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { useToastStore } from '@stores/useToastStore';
import { Empty, inputClass, isoToday, Loading, Option, Row, saveCsv, useRun, useWords } from '../kit';
import { messageOf } from '../messages';
import { Chip, FieldCell } from './fields';
import { groupsOf } from './form';
import { Def, each, Outcome, refusal, runner, useCatalog, useTree } from './store';
import { Col, Item, Menu, Pager, Table, usePageSize } from './table';
import { useFieldWords } from './words';

const EXPORT_MAX = 5000;
const FILTERS = ['select', 'multi_select', 'boolean', 'reference', 'category', 'tags'];
/** The server knows these by name; every other filter is a field of the workspace itself. */
const NAMED = ['kind', 'status', 'stockStatus', 'warehouseId', 'categoryId', 'cat', 'type', 'dtype'];

/** Asks an action again whenever its question changes. An answer that arrives late is dropped. */
export function useAction<T = Row>(action: string, input: object | null, call?: <R>(action: string, input?: object) => Promise<R>) {
    const { lang } = useWords();
    const [state, setState] = useState<{ data: T | null; error: unknown }>({ data: null, error: null });
    const [turn, setTurn] = useState(0);
    const key = input && JSON.stringify(input);
    useEffect(() => {
        if (!key) return;
        let live = true;
        (call ?? runner(action))<T>(action, JSON.parse(key) as object).then((data) => live && setState({ data, error: null }), (error: unknown) => live && setState((s) => ({ data: s.data, error })));
        return () => { live = false; };
    }, [action, key, turn]); // eslint-disable-line react-hooks/exhaustive-deps
    const reload = useCallback(() => setTurn((n) => n + 1), []);
    return { data: state.data, error: state.error ? messageOf(state.error, lang) : null, refused: refusal(state.error).reason_code as string | undefined, reload };
}

/** Deletes one, or says why it cannot and what can be done instead. */
function RemoveOne({ text, work, onDone, instead }: { text: string; work: () => Promise<unknown>; onDone: () => void; instead?: (code: string) => { label: string; act: () => void } | undefined }) {
    const { tr, lang } = useWords();
    const { close } = useModalStore();
    const [busy, setBusy] = useState(false);
    const [no, setNo] = useState<{ text: string; code: string } | null>(null);
    const other = no && instead?.(no.code);
    const go = async () => {
        setBusy(true);
        try { await work(); close(); onDone(); } catch (e) { setNo({ text: messageOf(e, lang), code: refusal(e).reason_code ?? '' }); setBusy(false); }
    };
    return (
        <div className="space-y-5">
            <p dir="auto" className="text-pretty text-body-sm text-carbon-600">{no ? no.text : text}</p>
            <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={close} autoFocus>{no ? tr('Close', 'إغلاق') : tr('Cancel', 'إلغاء')}</Button>
                {other ? <Button onClick={() => { close(); other.act(); }}>{other.label}</Button> : !no && <Button variant="danger" loading={busy} onClick={() => void go()}>{tr('Delete', 'حذف')}</Button>}
            </div>
        </div>
    );
}

/** Deletes the ticked ones and names each one that had to stay. */
function RemoveMany({ rows, name, work, onDone }: { rows: Row[]; name: (r: Row) => string; work: (id: string) => Promise<unknown>; onDone: (o: Outcome) => void }) {
    const { tr, lang } = useWords();
    const { close } = useModalStore();
    const [busy, setBusy] = useState(false);
    const [out, setOut] = useState<Outcome | null>(null);
    const go = async () => {
        setBusy(true);
        const result = await each(rows.map((r) => r.id), work, (e) => messageOf(e, lang));
        onDone(result);
        if (result.failed.length) setOut(result);
        else close();
    };
    const line = 'max-h-60 space-y-1.5 overflow-y-auto text-body-sm';
    return (
        <div className="space-y-5">
            {out ? (
                <>
                    <p className="text-body-sm text-carbon-600">{tr(`${out.done.length} deleted. These stayed:`, `حُذف ${out.done.length}. وبقي ما يلي:`)}</p>
                    <ul className={line}>{out.failed.map((f) => <li key={f.id}><b dir="auto">{name(rows.find((r) => r.id === f.id)!)}</b><span className="block text-xs text-carbon-500">{f.reason}</span></li>)}</ul>
                </>
            ) : (
                <>
                    <p className="text-body-sm text-carbon-600">{tr(`Delete these ${rows.length}? Whatever is still on an order or in stock is kept.`, `هل تريد حذف هذه العناصر (${rows.length})؟ ما زال مطلوبًا أو به مخزون سيبقى.`)}</p>
                    <ul className={cn(line, 'text-carbon-800')}>{rows.map((r) => <li key={r.id} dir="auto" className="truncate">{name(r)}</li>)}</ul>
                </>
            )}
            <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={close}>{out ? tr('Close', 'إغلاق') : tr('Cancel', 'إلغاء')}</Button>
                {!out && <Button variant="danger" loading={busy} onClick={() => void go()}>{tr('Delete', 'حذف')}</Button>}
            </div>
        </div>
    );
}

interface Props {
    /** "product", "service" or "warehouse": the first word of its actions. */
    noun: string;
    defs: Def[];
    /** Cells that say more than one field does. */
    cells: Record<string, (row: Row, reload: () => void) => ReactNode>;
    hide?: string[];
    /** Numbers stand at the end of their column. */
    sorts: readonly Option[];
    start: { sort: string; dir: 'asc' | 'desc' };
    hint: string;
    kpis: (k: Row) => ReactNode;
    add: string;
    onAdd: (reload: () => void) => void;
    onImport?: (reload: () => void) => void;
    empty: string;
    menu: (row: Row, reload: () => void) => Item[];
    canStatus?: boolean;
    more?: (reload: () => void) => Item[];
    lines: (items: Row[]) => unknown[][];
    file: string;
    deleteText: (name: string) => string;
    instead?: (code: string, row: Row) => { label: string; act: () => void } | undefined;
    /** Something in here changed what other parts of the page show. */
    onChanged?: () => void;
    note?: ReactNode;
    /** What is written on each of them when they are shown by their pictures. */
    scene?: { label: string; eyebrow: string; item: (row: Row) => Omit<Thing, 'id'> };
}

export function CatalogList({ noun, defs, cells, hide = [], sorts, start, hint, kpis, add, onAdd, onImport, empty, menu, canStatus, more, lines, file, deleteText, instead, onChanged, note, scene }: Props) {
    const { tr, lang, say, num } = useWords();
    const { label, choice } = useFieldWords();
    const { options, tags } = useCatalog();
    const tree = useTree();
    const { busy, run } = useRun();
    const show = useToastStore((s) => s.show);
    const { open } = useModalStore();
    const [typed, setTyped] = useState('');
    const [q, setQ] = useState('');
    const [picked, setPicked] = useState<Record<string, string>>({});
    const [deep, setDeep] = useState(true);
    const [filtering, setFiltering] = useState(false);
    const [sort, setSort] = useState(start);
    const [page, setPage] = useState(1);
    const [perPage, setPerPage] = usePageSize(file);
    const [ticked, setTicked] = useState<string[]>([]);
    useEffect(() => {
        if (typed.trim() === q) return;
        const wait = setTimeout(() => { setQ(typed.trim()); setPage(1); }, 300);
        return () => clearTimeout(wait);
    }, [typed, q]);

    const chosen = Object.entries(picked).filter(([, v]) => v);
    const custom = Object.fromEntries(chosen.filter(([k]) => !NAMED.includes(k) && k !== 'tags'));
    // The same question for the page and for the file; only the pages differ.
    const question = (words: string) => ({
        ...(words ? { q: words } : {}), ...Object.fromEntries(chosen.filter(([k]) => NAMED.includes(k))), ...(picked.categoryId ? { includeDescendants: deep } : {}), ...(picked.tags ? { tags: [picked.tags] } : {}), ...(Object.keys(custom).length ? { custom } : {}), ...sort,
    });
    const asked = { ...question(q), page, perPage };
    const { data, error, reload } = useAction(`${noun}.list`, asked);
    const key = JSON.stringify(asked);
    // A tick belongs to the rows on the screen, so nobody deletes what they no longer see.
    useEffect(() => setTicked([]), [key]);
    const rows: Row[] = data?.items ?? [];
    if (data && page > 1 && !rows.length && data.total) setPage(Math.max(1, Math.ceil(data.total / perPage)));
    const changed = () => { reload(); onChanged?.(); };
    const work = runner(`${noun}.list`);
    const name = (r: Row) => String(r.name);

    const order = groupsOf(defs);
    const sorted = [...defs].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || a.order - b.order).filter((d) => d.visible);
    const cols: Col[] = sorted.filter((d) => d.showInTable && !hide.includes(d.key)).map((d) => ({
        key: d.key, label: label(d), end: ['number', 'decimal', 'currency'].includes(d.type), cell: (row) => cells[d.key]?.(row, changed) ?? <FieldCell def={d} row={row} currency={options.currency ?? 'USD'} />,
    }));
    const filters = sorted.filter((d) => d.isFilterable && FILTERS.includes(d.type)).map((d) => ({
        key: d.key, label: label(d),
        options: (d.type === 'boolean' ? [['true', tr('Yes', 'نعم')], ['false', tr('No', 'لا')]]
            : d.type === 'category' ? tree.flat.map((c) => [c.id, tree.pathLabel(c.id)])
            : d.type === 'tags' ? tags.map((t) => [t.id, t.name])
            : d.type === 'reference' ? (d.key === 'warehouseId' ? (options.warehouses ?? []).map((w: Row) => [w.id, `${w.code} · ${w.name}`]) : [])
            : (d.options ?? []).filter((o) => !o.archived).map((o) => [o.value, choice(d, o.value)])) as string[][],
    })).filter((f) => f.options.length);
    const setFilter = (k: string, v: string) => { setPicked((s) => ({ ...s, [k]: v })); setPage(1); };
    const clear = () => { setTyped(''); setQ(''); setPicked({}); setDeep(true); setPage(1); };

    const tell = (out: Outcome, all: string, some: string) => show(out.failed.length ? some : all, out.failed.length ? 'error' : undefined);
    const setStatus = async (status: 'active' | 'inactive') => {
        const out = await run('status', () => each(ticked, (id) => work(`${noun}.setStatus`, { id, status }), (e) => messageOf(e, lang)));
        if (!out) return;
        changed();
        // Those that were refused stay ticked, one press away from another try.
        setTicked(out.failed.map((f) => f.id));
        tell(out, tr(`${out.done.length} updated.`, `تم تحديث ${out.done.length}.`), tr(`${out.done.length} updated, ${out.failed.length} skipped.`, `تم تحديث ${out.done.length} وتخطي ${out.failed.length}.`));
    };
    const statusOf = (row: Row, status: 'active' | 'inactive') => void run(row.id, () => work(`${noun}.setStatus`, { id: row.id, status }), status === 'active' ? tr(`${row.name} is now active.`, `«${row.name}» أصبح نشطًا.`) : tr(`${row.name} is now inactive.`, `«${row.name}» أصبح غير نشط.`)).then((r) => r && changed());
    const remove = (row: Row) => open(tr('Delete', 'حذف'), (
        <RemoveOne text={deleteText(row.name)} work={() => work(`${noun}.delete`, { id: row.id })} onDone={() => { changed(); show(tr(`${row.name} was deleted.`, `تم حذف «${row.name}».`)); }}
            instead={(code) => (code === 'product_in_use' && row.status === 'active' ? { label: tr('Set inactive', 'إيقاف'), act: () => statusOf(row, 'inactive') } : instead?.(code, row))} />
    ));
    const removeTicked = () => open(tr('Delete', 'حذف'), (
        <RemoveMany rows={rows.filter((r) => ticked.includes(r.id))} name={name} work={(id) => work(`${noun}.delete`, { id })} onDone={(out) => {
            changed();
            setTicked(out.failed.map((f) => f.id));
            tell(out, tr(`${out.done.length} deleted.`, `تم حذف ${out.done.length}.`), tr(`${out.done.length} deleted, ${out.failed.length} skipped.`, `حُذف ${out.done.length} وتم تخطي ${out.failed.length}.`));
        }} />
    ));
    const save = () => run('csv', async () => {
        const all = await work(`${noun}.list`, { ...question(typed.trim()), page: 1, perPage: EXPORT_MAX });
        saveCsv(`${file}-${isoToday()}`, lines(all.items));
        if (all.total > all.items.length) show(tr(`Only the first ${num(all.items.length)} of ${num(all.total)} rows were exported. Filter the list to get the rest.`, `تم تصدير أول ${num(all.items.length)} صف فقط من ${num(all.total)}. استخدم الفلاتر للحصول على الباقي.`), 'error');
    });
    const items = (row: Row): Item[] => [
        ...menu(row, changed),
        ...(canStatus ? [{ label: row.status === 'active' ? tr('Set inactive', 'إيقاف') : tr('Set active', 'تفعيل'), act: () => statusOf(row, row.status === 'active' ? 'inactive' : 'active') }] : []),
        { label: tr('Delete', 'حذف'), act: () => remove(row), danger: true },
    ];
    const narrowed = Boolean(q || chosen.length);
    const addButton = <Button onClick={() => onAdd(changed)}><Plus size={16} />{add}</Button>;
    const others = more?.(changed) ?? [];
    const things: Thing[] = scene ? rows.map((r) => { const first = items(r)[0]; return { id: r.id, onOpen: first.act, open: first.label, ...scene.item(r) }; }) : [];
    const [thing, pickThing] = usePicked(things);

    return (
        <div className="space-y-4">
            {data && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{kpis(data.kpis)}</div>}
            {note}
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 basis-48">
                    <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-carbon-400" aria-hidden />
                    <input type="search" dir="auto" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tr('Search', 'بحث')} placeholder={hint} className={cn(inputClass, 'h-10 ps-9')} />
                </div>
                {filters.length > 0 && <Button variant="secondary" aria-expanded={filtering} onClick={() => setFiltering(!filtering)}><SlidersHorizontal size={16} />{tr('Filters', 'فلاتر')}{chosen.length > 0 && <span className="tabular-nums">({chosen.length})</span>}</Button>}
                <div className="flex">
                    <Select aria-label={tr('Sort by', 'ترتيب حسب')} value={sort.sort} onChange={(e) => { setSort({ ...sort, sort: e.target.value }); setPage(1); }} className={cn(inputClass, 'h-10 w-auto rounded-e-none')}>{sorts.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>
                    <Button variant="secondary" className="rounded-s-none border-s-0 px-2.5" aria-label={sort.dir === 'asc' ? tr('Smallest first', 'الأصغر أولًا') : tr('Largest first', 'الأكبر أولًا')} title={sort.dir === 'asc' ? tr('Smallest first', 'الأصغر أولًا') : tr('Largest first', 'الأكبر أولًا')} onClick={() => { setSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' }); setPage(1); }}><ArrowDownUp size={16} className={cn(sort.dir === 'asc' && '-scale-y-100')} /></Button>
                </div>
                <Button variant="secondary" className="px-3" disabled={!rows.length} loading={busy === 'csv'} aria-label={tr('Export as CSV', 'تصدير CSV')} title={tr('Export as CSV', 'تصدير CSV')} onClick={() => void save()}><Download size={16} /></Button>
                {onImport && <Button variant="secondary" className="px-3" aria-label={tr('Import a CSV', 'استيراد CSV')} title={tr('Import a CSV', 'استيراد CSV')} onClick={() => onImport(changed)}><Upload size={16} /></Button>}
                {addButton}
                {others.length > 0 && <Menu label={tr('More actions', 'إجراءات أخرى')} items={others} />}
            </div>
            {filtering && (
                <div className="grid grid-cols-1 gap-3 rounded-2xl border border-carbon-200 bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
                    {filters.map((f) => (
                        <div key={f.key} className="min-w-0 space-y-1.5">
                            <label className="block space-y-1.5 text-xs font-medium text-carbon-600">
                                <span>{f.label}</span>
                                <Select aria-label={f.label} value={picked[f.key] ?? ''} onChange={(e) => setFilter(f.key, e.target.value)} className={cn(inputClass, 'h-10 font-normal')}>
                                    <option value="">{tr('All', 'الكل')}</option>
                                    {f.options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
                                </Select>
                            </label>
                            {f.key === 'categoryId' && picked.categoryId && <label className="flex items-center gap-2 text-xs text-carbon-600"><Check type="checkbox" checked={deep} onChange={(e) => { setDeep(e.target.checked); setPage(1); }} />{tr('Include subcategories', 'مع التصنيفات الفرعية')}</label>}
                        </div>
                    ))}
                </div>
            )}
            {chosen.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    {filters.filter((f) => picked[f.key]).map((f) => <Chip key={f.key} label={`${tr('Remove filter', 'إزالة الفلتر')} ${f.label}`} onRemove={() => setFilter(f.key, '')}>{f.label}: {f.options.find(([v]) => v === picked[f.key])?.[1] ?? '…'}{f.key === 'categoryId' && deep && tree.children(picked.categoryId).length > 0 ? tr(' + subcategories', ' + الفرعية') : ''}</Chip>)}
                    <Button variant="ghost" size="sm" onClick={clear}>{tr('Clear all', 'مسح الكل')}</Button>
                </div>
            )}
            {ticked.length > 0 && (
                <div role="region" aria-label={tr('Selected rows', 'الصفوف المحددة')} className="flex flex-wrap items-center gap-2 rounded-xl bg-carbon-100 px-4 py-2 text-body-sm">
                    <span className="me-auto font-medium text-carbon-900">{tr(`${ticked.length} selected`, `المحدد: ${ticked.length}`)}</span>
                    {canStatus && <Button size="sm" variant="secondary" disabled={busy === 'status'} onClick={() => void setStatus('active')}>{tr('Set active', 'تفعيل')}</Button>}
                    {canStatus && <Button size="sm" variant="secondary" disabled={busy === 'status'} onClick={() => void setStatus('inactive')}>{tr('Set inactive', 'إيقاف')}</Button>}
                    <Button size="sm" variant="danger" disabled={busy === 'status'} onClick={removeTicked}>{tr('Delete', 'حذف')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setTicked([])}>{tr('Clear', 'إلغاء التحديد')}</Button>
                </div>
            )}
            {error && data && <p role="alert" className="text-body-sm text-error">{error}</p>}
            {!data ? <Loading error={error} reload={reload} /> : !rows.length ? (
                <Empty text={narrowed ? tr('Nothing matches your search.', 'لا توجد نتائج مطابقة.') : empty} action={narrowed ? <Button variant="secondary" size="sm" onClick={clear}>{tr('Clear all', 'مسح الكل')}</Button> : addButton} />
            ) : (
                <>
                    {(() => {
                        const table = (
                            <div className="space-y-4">
                                <Table cols={cols} rows={rows} name={name} menu={items} picked={ticked} onPick={setTicked} />
                                <Pager page={page} perPage={perPage} total={data.total} go={setPage} setPerPage={(n) => { setPerPage(n); setPage(1); }} />
                            </div>
                        );
                        if (!scene) return table;
                        return (
                            <Stage
                                id={file} label={scene.label} list={table} panel={<Details item={thing} eyebrow={scene.eyebrow} />}
                                scene={<><Wall items={things.slice(0, 12)} picked={thing?.id} onPick={pickThing} />{data.total > 12 && <p className="mt-3 text-center text-xs text-carbon-500">{tr(`${num(data.total - Math.min(12, things.length))} more in the list below.`, `و${num(data.total - Math.min(12, things.length))} أخرى في القائمة بالأسفل.`)}</p>}</>}
                            />
                        );
                    })()}
                </>
            )}
        </div>
    );
}
