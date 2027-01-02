'use client';

/** How the catalog is built: the fields of its forms, the tree of categories, tags, add-ons, and when an order makes its invoice. */
import { Select } from '@components/Controls';
import { Eye, EyeOff, FolderPlus, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import Tabs from '@components/UI/Tabs';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, FieldBox, inputClass, Option, Row, useDialogs, useIsAdmin, useRun, useWords } from '../kit';
import { additionBody, additionFields, additionStart, KINDS } from './additions';
import { FieldEditor } from './field-editor';
import { groupsOf } from './form';
import { catalog, Def, useCatalog, useTree } from './store';
import { Menu } from './table';
import { TYPES, useFieldWords } from './words';

const ENTITIES: readonly Option[] = [['product_physical', ['Physical products', 'المنتجات المادية']], ['product_digital', ['Digital products', 'المنتجات الرقمية']], ['service', ['Services', 'الخدمات']], ['warehouse', ['Warehouses', 'المستودعات']]];

/* ── Fields ───────────────────────────────────────────────────────────── */

function Fields() {
    const { tr, say, label: named, num } = useWords();
    const { label, group } = useFieldWords();
    const { fields, options, load } = useCatalog();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const { sellsProducts, sellsPhysical, sellsServices } = options.profile ?? {};
    const shown = ENTITIES.filter(([e]) => (e === 'service' ? sellsServices : e === 'product_digital' ? sellsProducts : sellsProducts && sellsPhysical));
    const [entity, setEntity] = useState(shown[0]?.[0] ?? 'product_physical');
    const [gone, setGone] = useState<Def[]>([]);
    const all = fields.filter((f) => f.entityType === entity);
    const removed = async () => setGone(((await catalog('fields.list', { entityType: entity, includeArchived: true }).catch(() => ({ items: [] }))).items as Def[]).filter((f) => f.deletedAt));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { void removed(); }, [entity, fields]);
    const edit = (field?: Def) => dialogs.open(field ? tr('Edit the field', 'تعديل الحقل') : tr('Add a field', 'إضافة حقل'), <FieldEditor entity={entity} field={field} onDone={() => undefined} />, 'roomy');
    const act = (key: string, action: string, input: object, done?: string) => run(key, () => catalog(action, input), done).then(() => load('fields'));
    const remove = async (f: Def) => {
        const used = await run(f.id, () => catalog('fields.usage', { id: f.id }));
        if (!used) return;
        dialogs.confirm(tr('Remove the field', 'إزالة الحقل'), used.populatedCount
            ? tr(`“${label(f)}” has a value on ${num(used.populatedCount)} records. They are kept, and come back if you restore the field.`, `حقل «${label(f)}» له قيمة في ${num(used.populatedCount)} سجل. ستُحفظ وتعود إذا استرجعت الحقل.`)
            : tr(`Remove “${label(f)}”? You can restore it later.`, `هل تريد إزالة «${label(f)}»؟ يمكنك استرجاعه لاحقًا.`), tr('Remove', 'إزالة'), () => catalog('fields.delete', { id: f.id }), () => void load('fields'));
    };
    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Select aria-label={tr('Fields of', 'حقول')} value={entity} onChange={(e) => setEntity(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}>{shown.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>
                <Button onClick={() => edit()}><Plus size={16} />{tr('Add a field', 'إضافة حقل')}</Button>
            </div>
            {[...groupsOf(all), ...(all.some((f) => f.group === 'custom') ? [] : ['custom'])].map((g) => {
                const rows = all.filter((f) => f.group === g).sort((a, b) => a.order - b.order);
                const move = (at: number, to: number) => { const ids = rows.map((r) => r.id); ids.splice(to, 0, ...ids.splice(at, 1)); void act(g, 'fields.reorder', { entityType: entity, group: g, ids }); };
                return (
                    <Panel key={g} title={group(g)} bodyClassName="px-5">
                        {!rows.length ? <p className="py-4 text-body-sm text-carbon-500">{tr('Add a field for anything you need to know that is not here.', 'أضف حقلًا لأي معلومة تحتاجها وغير موجودة هنا.')}</p> : (
                            <ul className="divide-y divide-carbon-100">
                                {rows.map((f, i) => (
                                    <li key={f.id} className={cn('flex items-center gap-3 py-3', !f.visible && 'text-carbon-400')}>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span dir="auto" className="text-sm font-medium [overflow-wrap:anywhere]">{label(f)}</span>
                                                {f.required && <Badge>{tr('Required', 'إجباري')}</Badge>}
                                                {f.tier === 'custom' && !f.label.ar && <Badge tone="warn">{tr('Needs Arabic', 'ينقصه العربي')}</Badge>}
                                                {f.tier === 'custom' && !f.label.en && <Badge tone="warn">{tr('Needs English', 'ينقصه الإنجليزي')}</Badge>}
                                                {f.linkedWith.length > 0 && <Badge>{tr('Linked', 'مرتبط')}</Badge>}
                                                {f.isVariantAxis && <Badge>{tr('Variations', 'أشكال')}</Badge>}
                                                {f.tier === 'custom' && f.knowledgeIndexed && <Badge>{tr('Shared with the AI', 'يراه المساعد الذكي')}</Badge>}
                                            </div>
                                            <p className="mt-0.5 text-xs text-carbon-500">{say(TYPES[f.type] ?? [f.type, f.type])}{f.tier !== 'custom' && ` · ${tr('built in', 'أساسي')}`}</p>
                                        </div>
                                        {f.tier !== 'system' && <Button size="sm" variant="ghost" className="px-2" disabled={busy === f.id} aria-pressed={f.visible} aria-label={`${f.visible ? tr('Hide', 'إخفاء') : tr('Show', 'إظهار')} ${label(f)}`} title={f.visible ? tr('Hide', 'إخفاء') : tr('Show', 'إظهار')} onClick={() => void act(f.id, 'fields.update', { id: f.id, visible: !f.visible })}>{f.visible ? <Eye size={16} /> : <EyeOff size={16} />}</Button>}
                                        <Menu label={`${tr('Actions for', 'إجراءات')} ${label(f)}`} items={[
                                            { label: tr('Edit', 'تعديل'), act: () => edit(f) },
                                            { label: tr('Move up', 'تحريك لأعلى'), off: i === 0, act: () => move(i, i - 1) }, { label: tr('Move down', 'تحريك لأسفل'), off: i === rows.length - 1, act: () => move(i, i + 1) },
                                            ...(f.tier === 'custom' ? [{ label: tr('Remove', 'إزالة'), danger: true, act: () => void remove(f) }] : []),
                                        ]} />
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Panel>
                );
            })}
            {gone.length > 0 && (
                <Panel title={tr('Removed fields', 'حقول تمت إزالتها')} sub={named(ENTITIES, entity)} bodyClassName="px-5">
                    <ul className="divide-y divide-carbon-100">{gone.map((f) => <li key={f.id} className="flex items-center justify-between gap-3 py-3 text-body-sm"><span dir="auto" className="min-w-0">{label(f)}</span><Button size="sm" variant="secondary" loading={busy === f.id} aria-label={`${tr('Restore', 'استرجاع')} ${label(f)}`} onClick={() => void act(f.id, 'fields.restore', { id: f.id }, tr('The field is back with its values.', 'عاد الحقل بقيمه.'))}>{tr('Restore', 'استرجاع')}</Button></li>)}</ul>
                </Panel>
            )}
        </div>
    );
}

/* ── Categories ───────────────────────────────────────────────────────── */

const NAMES: Field[] = [{ name: 'en', label: ['Name in English', 'الاسم بالإنجليزية'], hint: ['One language is enough.', 'لغة واحدة تكفي.'] }, { name: 'ar', label: ['Name in Arabic', 'الاسم بالعربية'] }];

function Categories() {
    const { tr, num } = useWords();
    const { load, options } = useCatalog();
    const tree = useTree();
    const dialogs = useDialogs();
    const depth: number = options.limits?.depth ?? 3;
    const again = () => void load('categories');
    const write = (title: string, action: string, input: Row, initial?: Row) => dialogs.form(title, { fields: NAMES, initial, onDone: again, save: (b) => catalog(action, { ...input, name: { en: b.en || b.ar || '', ar: b.ar ?? '' } }) });
    const height = (id: string): number => 1 + Math.max(0, ...tree.children(id).map((c) => height(c.id)));
    const move = (c: Row) => {
        const inside = [c.id, ...tree.under(c.id)];
        const targets = tree.flat.filter((t) => !inside.includes(t.id) && t.depth + height(c.id) <= depth);
        dialogs.form(tr('Move to…', 'نقل إلى…'), {
            submit: tr('Move', 'نقل'), initial: { parentId: c.parentId ?? '' }, onDone: again, save: (b) => catalog('category.move', { id: c.id, parentId: b.parentId ?? null }),
            fields: [{ name: 'parentId', label: ['Inside', 'داخل'], type: 'select', options: [['', ['Top level', 'المستوى الأول']], ...targets.map((t) => [t.id, [tree.pathLabel(t.id), tree.pathLabel(t.id)]] as const)] }],
        });
    };
    const remove = (c: Row) => {
        const name = tree.label(c.id);
        if (tree.children(c.id).length) return dialogs.open(tr('Delete', 'حذف'), <p className="text-body-sm text-carbon-600">{tr('Move or delete the categories inside it first.', 'انقل التصنيفات التي بداخله أو احذفها أولًا.')}</p>);
        if (!c.productCount) return dialogs.confirm(tr('Delete', 'حذف'), tr(`Delete the category “${name}”?`, `هل تريد حذف تصنيف «${name}»؟`), tr('Delete', 'حذف'), () => catalog('category.delete', { id: c.id }), again);
        dialogs.form(tr('Delete', 'حذف'), {
            submit: tr('Delete', 'حذف'), onDone: again, save: (b) => catalog('category.delete', { id: c.id, reassignTo: b.reassignTo ?? null }),
            fields: [{ name: 'reassignTo', label: [`${c.productCount} records are in “${name}”. Move them to`, `في «${name}» ${c.productCount} سجل. انقلها إلى`], type: 'select', options: [['', ['Uncategorised', 'بلا تصنيف']], ...tree.flat.filter((t) => t.id !== c.id).map((t) => [t.id, [tree.pathLabel(t.id), tree.pathLabel(t.id)]] as const)] }],
        });
    };
    const branch = (parent: string | null): React.ReactNode => tree.children(parent).map((c) => {
        const beside = tree.children(parent).map((x) => x.id as string);
        const at = beside.indexOf(c.id);
        const shift = (to: number) => { const ids = [...beside]; ids.splice(to, 0, ...ids.splice(at, 1)); void catalog('category.reorder', { parentId: parent, ids }).then(again, again); };
        const inside = tree.total(c.id);
        return (
            <li key={c.id}>
                <div className="flex items-center gap-3 border-b border-carbon-100 py-2.5" style={{ paddingInlineStart: (c.depth - 1) * 20 }}>
                    <span dir="auto" className="min-w-0 flex-1 text-sm font-medium text-carbon-900 [overflow-wrap:anywhere]">{tree.label(c.id)}</span>
                    <span className="text-xs tabular-nums text-carbon-500" title={tr('Records here', 'السجلات هنا')}>{num(c.productCount)}{inside !== c.productCount && ` / ${num(inside)}`}</span>
                    <Menu label={`${tr('Actions for', 'إجراءات')} ${tree.label(c.id)}`} items={[
                        ...(c.depth < depth ? [{ label: tr('Add one inside', 'إضافة تصنيف داخله'), act: () => write(tr('Add a category', 'إضافة تصنيف'), 'category.create', { parentId: c.id }) }] : []),
                        { label: tr('Rename', 'إعادة تسمية'), act: () => write(tr('Rename', 'إعادة تسمية'), 'category.update', { id: c.id }, c.name) },
                        { label: tr('Move to…', 'نقل إلى…'), act: () => move(c) }, { label: tr('Move up', 'تحريك لأعلى'), off: at === 0, act: () => shift(at - 1) }, { label: tr('Move down', 'تحريك لأسفل'), off: at === beside.length - 1, act: () => shift(at + 1) },
                        { label: tr('Delete', 'حذف'), danger: true, act: () => remove(c) },
                    ]} />
                </div>
                <ul>{branch(c.id)}</ul>
            </li>
        );
    });
    const add = <Button size="sm" onClick={() => write(tr('Add a category', 'إضافة تصنيف'), 'category.create', { parentId: null })}><FolderPlus size={14} />{tr('Add a category', 'إضافة تصنيف')}</Button>;
    if (!tree.flat.length) return <Empty text={tr(`Group what you sell, up to ${depth} levels deep. Products and services share the same categories.`, `رتّب ما تبيعه في تصنيفات حتى ${depth} مستويات. المنتجات والخدمات تشترك في نفس التصنيفات.`)} action={add} />;
    return <Panel title={tr('Categories', 'التصنيفات')} sub={tr('Records in the category itself / with the ones inside it', 'السجلات في التصنيف نفسه / مع ما بداخله')} action={add} bodyClassName="px-5 pb-3"><ul>{branch(null)}</ul></Panel>;
}

/* ── Tags and add-ons ─────────────────────────────────────────────────── */

function Tags() {
    const { tr, num } = useWords();
    const { tags, load, options } = useCatalog();
    const dialogs = useDialogs();
    const merge = useMerge();
    const [q, setQ] = useState('');
    const again = () => void load('tags');
    const name: Field[] = [{ name: 'name', label: ['Name', 'الاسم'], required: true }];
    const shown = tags.filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase()));
    const add = <Button size="sm" disabled={tags.length >= (options.limits?.tags ?? 200)} onClick={() => dialogs.form(tr('Add a tag', 'إضافة وسم'), { fields: name, onDone: again, save: (b) => catalog('tag.create', b) })}><Plus size={14} />{tr('Add a tag', 'إضافة وسم')}</Button>;
    if (!tags.length) return <Empty text={tr('Tags group things in any way you like, such as “summer” or “gift”. Everyone can add them while filling a product.', 'الوسوم تجمع العناصر بأي طريقة تناسبك، مثل «صيفي» أو «هدايا». يمكن للجميع إضافتها أثناء كتابة المنتج.')} action={add} />;
    return (
        <Panel title={tr('Tags', 'الوسوم')} action={add} bodyClassName="px-5 pb-3">
            {tags.length > 6 && <input type="search" dir="auto" aria-label={tr('Search tags', 'بحث في الوسوم')} placeholder={tr('Search tags', 'بحث في الوسوم')} value={q} onChange={(e) => setQ(e.target.value)} className={cn(inputClass, 'my-3 h-10')} />}
            <ul className="divide-y divide-carbon-100">
                {shown.map((t) => (
                    <li key={t.id} className="flex items-center gap-3 py-2.5">
                        <span dir="auto" className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{t.name}</span><span className="text-xs tabular-nums text-carbon-500">{tr(`on ${num(t.usageCount)}`, `على ${num(t.usageCount)}`)}</span>
                        <Menu label={`${tr('Actions for', 'إجراءات')} ${t.name}`} items={[
                            { label: tr('Rename', 'إعادة تسمية'), act: () => dialogs.form(tr('Rename', 'إعادة تسمية'), { fields: name, initial: t, onDone: again, save: (b) => catalog('tag.rename', { id: t.id, ...b }) }) },
                            ...(tags.length > 1 ? [{ label: tr('Merge into…', 'دمج في…'), act: () => merge('tag', t, tags, again) }] : []),
                            { label: tr('Delete', 'حذف'), danger: true, act: () => dialogs.confirm(tr('Delete', 'حذف'), t.usageCount ? tr(`“${t.name}” comes off ${num(t.usageCount)} records.`, `سيُزال «${t.name}» من ${num(t.usageCount)} سجل.`) : tr(`Delete the tag “${t.name}”?`, `هل تريد حذف وسم «${t.name}»؟`), tr('Delete', 'حذف'), () => catalog('tag.delete', { id: t.id }), again) },
                        ]} />
                    </li>
                ))}
            </ul>
            {!shown.length && <p className="py-3 text-body-sm text-carbon-500">{tr('Nothing matches your search.', 'لا توجد نتائج مطابقة.')}</p>}
        </Panel>
    );
}

/** One of two that mean the same goes, and everything that had it gets the other. */
function useMerge() {
    const { tr } = useWords();
    const dialogs = useDialogs();
    return (noun: 'tag' | 'addition', from: Row, rows: Row[], again: () => void) => dialogs.form(tr(`Merge “${from.name}”`, `دمج «${from.name}»`), {
        submit: tr('Merge', 'دمج'), onDone: again, save: (b) => catalog(`${noun}.merge`, { fromId: from.id, intoId: b.intoId }),
        fields: [{ name: 'intoId', label: ['Keep this one instead', 'أبقِ هذا بدلًا منه'], type: 'select', hint: ['This cannot be undone.', 'لا يمكن التراجع عن ذلك.'], options: rows.filter((r) => r.id !== from.id).map((r) => [r.id, [r.name, r.name]] as const) }],
    });
}

function Additions() {
    const { tr, num, money, label } = useWords();
    const { additions, options, load } = useCatalog();
    const dialogs = useDialogs();
    const { run } = useRun();
    const merge = useMerge();
    const [q, setQ] = useState('');
    const again = () => void load('additions');
    const edit = (a?: Row) => dialogs.form(a ? tr('Edit the add-on', 'تعديل الإضافة') : tr('Add an add-on', 'إضافة عنصر إضافي'), { fields: additionFields, initial: additionStart(a), keepEmpty: true, onDone: again, save: (b) => catalog(a ? 'addition.update' : 'addition.create', { ...(a ? { id: a.id } : {}), ...additionBody(b) }) });
    const add = <Button size="sm" onClick={() => edit()}><Plus size={14} />{tr('Add an add-on', 'إضافة عنصر إضافي')}</Button>;
    const shown = additions.filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase()));
    if (!additions.length) return <Empty text={tr('Things a customer can add to an order: gift wrap, an engraving, setting it up. Make them here, then choose them on each product.', 'أشياء يضيفها العميل لطلبه: تغليف هدية أو نقش أو تركيب. أنشئها هنا ثم اخترها في كل منتج.')} action={add} />;
    return (
        <Panel title={tr('Add-ons', 'الإضافات')} action={add} bodyClassName="px-5 pb-3">
            {additions.length > 6 && <input type="search" dir="auto" aria-label={tr('Search add-ons', 'بحث في الإضافات')} placeholder={tr('Search add-ons', 'بحث في الإضافات')} value={q} onChange={(e) => setQ(e.target.value)} className={cn(inputClass, 'my-3 h-10')} />}
            <ul className="divide-y divide-carbon-100">
                {shown.map((a) => (
                    <li key={a.id} className="flex items-center gap-3 py-3">
                        <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5"><span dir="auto" className="text-sm font-medium [overflow-wrap:anywhere]">{a.name}</span>{a.status !== 'active' && <Badge>{tr('Inactive', 'غير نشطة')}</Badge>}</div>
                            <p className="mt-0.5 text-xs text-carbon-500">{[label(KINDS, a.kind), a.defaultPrice ? money(a.defaultPrice, options.currency) : tr('Free', 'مجانًا'), tr(`on ${num(a.usageCount)} items`, `على ${num(a.usageCount)} عنصر`), a.capture === 'text' && (a.captureOptional ? tr('asks for a text (optional)', 'تطلب نصًا (اختياري)') : tr('asks for a text', 'تطلب نصًا')), !a.scalesWithParent && tr('once per line', 'مرة لكل بند')].filter(Boolean).join(' · ')}</p>
                        </div>
                        <Menu label={`${tr('Actions for', 'إجراءات')} ${a.name}`} items={[
                            { label: tr('Edit', 'تعديل'), act: () => edit(a) },
                            { label: a.status === 'active' ? tr('Set inactive', 'إيقاف') : tr('Set active', 'تفعيل'), act: () => void run(a.id, () => catalog('addition.setStatus', { id: a.id, status: a.status === 'active' ? 'inactive' : 'active' })).then(again) },
                            ...(additions.length > 1 ? [{ label: tr('Merge into…', 'دمج في…'), act: () => merge('addition', a, additions, again) }] : []),
                            { label: tr('Delete', 'حذف'), danger: true, act: () => dialogs.confirm(tr('Delete', 'حذف'), a.usageCount ? tr(`“${a.name}” comes off ${num(a.usageCount)} items. Past orders keep it.`, `ستُزال «${a.name}» من ${num(a.usageCount)} عنصر. تبقى في الطلبات السابقة.`) : tr(`Delete the add-on “${a.name}”?`, `هل تريد حذف الإضافة «${a.name}»؟`), tr('Delete', 'حذف'), () => catalog('addition.delete', { id: a.id }), again) },
                        ]} />
                    </li>
                ))}
            </ul>
        </Panel>
    );
}

/* ── Invoices ─────────────────────────────────────────────────────────── */

const WHEN: readonly Option[] = [['never', ['Never: somebody makes it', 'أبدًا: ينشئها شخص']], ['when_paid', ['When the order is paid', 'عند دفع الطلب']], ['when_fulfilled', ['When the order is delivered', 'عند تسليم الطلب']]];

function Invoices() {
    const { tr } = useWords();
    const { options, load } = useCatalog();
    const { busy, run } = useRun();
    const kept: Row = options.invoicing ?? {};
    const [v, setV] = useState({ autoInvoice: kept.autoInvoice ?? 'never', autoSend: Boolean(kept.autoSend) });
    const same = v.autoInvoice === kept.autoInvoice && v.autoSend === kept.autoSend;
    return (
        <Panel title={tr('Invoices of orders', 'فواتير الطلبات')}>
            <div className="max-w-lg space-y-5">
                {!kept.financeEnabled && <p className="rounded-lg bg-warning-bg px-3 py-2 text-body-sm text-warning">{tr('The Finance section is off, so no invoice is made until it is turned on.', 'قسم المالية مغلق، فلن تُنشأ أي فاتورة حتى يتم تشغيله.')}</p>}
                <FieldBox field={{ name: 'autoInvoice', label: ['Make the invoice by itself', 'إنشاء الفاتورة تلقائيًا'], type: 'select', options: WHEN }} value={v.autoInvoice} onChange={(x) => setV({ autoInvoice: x, autoSend: x === 'never' ? false : v.autoSend })} />
                {v.autoInvoice !== 'never' && <FieldBox field={{ name: 'autoSend', label: ['Send it to the customer at once', 'إرسالها للعميل مباشرة'], type: 'switch', hint: ['Off: it waits as a draft for you to look at.', 'عند الإيقاف: تبقى مسودة حتى تراجعها.'] }} value={v.autoSend} onChange={(x) => setV({ ...v, autoSend: Boolean(x) })} />}
                <Button disabled={same} loading={busy === 'save'} onClick={() => void run('save', () => catalog('invoicing.update', v), tr('Saved.', 'تم الحفظ.')).then(() => load('options'))}>{tr('Save', 'حفظ')}</Button>
            </div>
        </Panel>
    );
}

export function SettingsTab() {
    const { tr } = useWords();
    const admin = useIsAdmin();
    const [part, setPart] = useState<'fields' | 'categories' | 'tags' | 'additions' | 'invoices'>('fields');
    if (!admin) return <Empty text={tr('Only admins of this workspace can change how the catalog is built.', 'مديرو مساحة العمل فقط يمكنهم تغيير بناء الكتالوج.')} />;
    return (
        <>
            <Tabs ariaLabel={tr('Catalog settings', 'إعدادات الكتالوج')} active={part} onChange={setPart} tabs={[{ key: 'fields', label: tr('Fields', 'الحقول') }, { key: 'categories', label: tr('Categories', 'التصنيفات') }, { key: 'tags', label: tr('Tags', 'الوسوم') }, { key: 'additions', label: tr('Add-ons', 'الإضافات') }, { key: 'invoices', label: tr('Invoices', 'الفواتير') }]} />
            {part === 'fields' && <Fields />}
            {part === 'categories' && <Categories />}
            {part === 'tags' && <Tags />}
            {part === 'additions' && <Additions />}
            {part === 'invoices' && <Invoices />}
        </>
    );
}
