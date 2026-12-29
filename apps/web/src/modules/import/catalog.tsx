'use client';

/** The import of products and of services, taught with the words of this workspace. */
import { useMemo } from 'react';
import type { Vocabulary } from '@shared/column-match';
import { COLUMNS, HIDDEN, LABELS, REQUIRED } from '@shared/file-columns';
import { Row, useIsAdmin, useWords, Words } from '../kit';
import { FieldEditor } from '../products/field-editor';
import { catalog, Def, useCatalog, useTree } from '../products/store';
import { useFieldWords } from '../products/words';
import type { FileField } from './map';
import { ImportWizard } from './wizard';

const PLACE: Record<string, string> = {
    balance: 'stock', minStock: 'stock', warehouseCode: 'stock', bin: 'stock', dtype: 'digital', delivery: 'digital', deliveryValue: 'digital', categoryPath: 'filing', tags: 'filing', additions: 'filing', variantOf: 'variations',
    durationMin: 'details', maxAttendees: 'details', platform: 'details', taskType: 'details', location: 'details', availableTime: 'details', clientLocationRequired: 'details',
};
const words = (o: { value: string; label: { en: string; ar: string } }) => [o.value, o.label.en, o.label.ar].filter(Boolean);

export function CatalogImport({ entity, onDone }: { entity: 'product' | 'service'; onDone: () => void }) {
    const { tr, lang } = useWords();
    const admin = useIsAdmin();
    const { options, fields: all, categories, tags, additions, load } = useCatalog();
    const tree = useTree();
    const { label } = useFieldWords();
    const goods = entity === 'product';
    const physical = options.profile?.sellsPhysical !== false;

    const { fields, known, sample } = useMemo(() => {
        const kinds = goods ? ['product_physical', 'product_digital', 'product_variant'] : ['service'];
        const builtIn = new Set<string>(COLUMNS[entity]);
        // Goods and files may each have a field of one name. In a file it is one column.
        const own = [...new Map(all.filter((d) => kinds.includes(d.entityType) && d.tier === 'custom' && !d.readOnly && !d.deletedAt && !builtIn.has(d.key)).map((d) => [d.key, d]).reverse() as [string, Def][]).values()].reverse();
        const live = (d: Def) => (d.options ?? []).filter((o) => !o.archived);
        const axes = own.filter((d) => goods && d.entityType === 'product_physical' && d.isVariantAxis && d.type === 'select');
        const deepest = [...categories].sort((a, b) => b.depth - a.depth)[0] as Row | undefined;
        const warehouse = (options.warehouses ?? []).find((w: Row) => w.status === 'active') as Row | undefined;
        const bin = warehouse?.bins?.[0]?.code as string | undefined;
        const path = deepest ? tree.filePath(deepest.id) : '';
        const some = tags.slice(0, 2).map((t) => t.name as string);
        const hints: Record<string, string> = {
            categoryPath: tr(`The full path, such as ${path || 'Furniture › Seating'}`, `المسار الكامل، مثل ${path || 'أثاث › كراسي'}`), tags: tr(`Several fit in one cell, such as ${some.join(', ') || 'clearance, fragile'}`, `يمكن كتابة أكثر من وسم في الخانة، مثل ${some.join('، ') || 'تخفيضات، قابل للكسر'}`),
            additions: tr(`The name and its price, such as ${additions[0]?.name ?? 'Gift wrap'} ${additions[0]?.defaultPrice || 25} ${options.currency ?? 'SAR'}. Several fit in one cell.`, `الاسم والسعر، مثل ${additions[0]?.name ?? 'تغليف هدية'} ${additions[0]?.defaultPrice || 25} ${options.currency ?? 'SAR'}. يمكن كتابة أكثر من إضافة في الخانة.`),
            warehouseCode: tr(`The code of a warehouse${warehouse ? `, such as ${warehouse.code}` : ''}. Only new products use it.`, `كود المستودع${warehouse ? `، مثل ${warehouse.code}` : ''}. يُستخدم للمنتجات الجديدة فقط.`),
            bin: bin ? tr(`A bin of that warehouse: ${warehouse!.code} has ${bin}. It may be empty when there is only one.`, `رف من نفس المستودع: في ${warehouse!.code} يوجد ${bin}. يمكن تركه فارغًا إذا كان هناك رف واحد.`) : tr('A bin of that warehouse. It may be empty when there is only one.', 'رف من نفس المستودع. يمكن تركه فارغًا إذا كان هناك رف واحد.'),
            balance: tr('Only new products start with it. Later the quantity changes with stock moves.', 'للمنتجات الجديدة فقط. بعد ذلك تتغير الكمية بحركات المخزون.'), kind: tr('physical or digital, and only for new products', 'مادي أو رقمي، وللمنتجات الجديدة فقط'),
            variantOf: tr('Makes the row one variation of that product, with its own quantity and price. One choice on each row.', 'يجعل الصف شكلًا من هذا المنتج بكمية وسعر خاصين به. اختيار واحد في كل صف.'),
        };
        const list: FileField[] = [
            ...COLUMNS[entity].filter((k) => !HIDDEN.includes(k)).map((key) => ({ key, label: LABELS[key][lang === 'ar' ? 1 : 0], group: REQUIRED[entity].includes(key) ? 'required' : PLACE[key] ?? 'basics', hint: hints[key], list: key === 'tags' || key === 'additions', names: all.filter((d) => kinds.includes(d.entityType) && d.key === key).flatMap((d) => [d.label.en, d.label.ar]).filter(Boolean) })),
            ...own.map((d) => {
                const axis = axes.includes(d);
                const two = live(d).slice(0, 2).map((o) => o.value).join(', ');
                return { key: d.key, label: label(d), type: d.type, group: axis ? 'variations' : 'custom', names: [d.label.en, d.label.ar].filter(Boolean), list: axis || d.type === 'multi_select', hint: axis ? tr(`Makes one variation for each choice, such as ${two || 'red, blue'}`, `ينشئ شكلًا لكل اختيار، مثل ${two || 'أحمر، أزرق'}`) : undefined };
            }),
        ];
        const vocabulary: Vocabulary = {
            warehouses: goods ? (options.warehouses ?? []).flatMap((w: Row) => [w.code, w.name].filter(Boolean)) : [], bins: goods ? (options.warehouses ?? []).flatMap((w: Row) => (w.bins ?? []).map((b: Row) => b.code)) : [],
            categories: categories.flatMap((c) => [c.name.en, c.name.ar, tree.pathLabel(c.id)].filter(Boolean)), tags: tags.map((t) => t.name), additions: additions.map((a) => a.name), options: Object.fromEntries(own.filter((d) => d.options?.length).map((d) => [d.key, live(d).flatMap(words)])),
        };
        return { fields: list, known: vocabulary, sample: { path, tags: some.join('|'), addition: additions[0] ? additions[0].name as string : '', warehouse: warehouse?.code as string | undefined, bin, axes: axes.map((d) => [d.key, live(d).slice(0, 2).map((o) => o.value).join('|')]), own: own.filter((d) => !axes.includes(d)).map((d) => d.key) } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [all, categories, tags, additions, options, entity, lang]);

    /** A file that is filled in with things this workspace really has: the quickest way to see what each column wants. */
    const template = (): unknown[][] => {
        const lines: unknown[][] = goods
            ? physical
                ? [['sku', 'name', 'kind', 'description', 'price', 'cost', 'uom', 'balance', 'minStock', 'barcode'], ['AUD-1001', tr('Wireless headset', 'سماعة لاسلكية'), 'physical', '', 429, 260, 'unit', 120, 20, '6281000110010']]
                : [['sku', 'name', 'kind', 'description', 'price', 'dtype', 'delivery', 'deliveryValue'], ['EBK-1001', tr('Recipe book', 'كتاب وصفات'), 'digital', '', 99, 'ebook', 'download_link', 'https://example.com/book.pdf']]
            // What matters depends on the type, so one row cannot show it.
            : [['name', 'type', 'description', 'durationMin', 'maxAttendees', 'platform', 'taskType', 'price', 'cost'], [tr('Consultation', 'استشارة'), 'time', '', 60, 1, 'google_meet', '', 750, 300], [tr('Stock count', 'جرد مخزون'), 'task', '', '', '', '', tr('Audit', 'مراجعة'), 400, 150]];
        const add = (key: string, value: unknown, always = false) => { if (value || always) lines.forEach((line, i) => line.push(i === 0 ? key : i === 1 ? value : '')); };
        add('categoryPath', sample.path);
        add('tags', sample.tags);
        add('additions', sample.addition);
        if (goods && physical) {
            add('warehouseCode', sample.warehouse);
            add('bin', sample.warehouse && sample.bin);
            for (const [key, value] of sample.axes) add(key, value);
        }
        for (const key of sample.own) add(key, '', true);
        return lines;
    };
    const updates: Words = goods ? ['A row whose code you already have updates that product. An empty cell changes nothing.', 'الصف الذي يوجد كوده لديك يحدّث نفس المنتج، والخانة الفارغة لا تغيّر شيئًا.'] : ['A row whose name you already have updates that service. An empty cell changes nothing.', 'الصف الذي يوجد اسمه لديك يحدّث نفس الخدمة، والخانة الفارغة لا تغيّر شيئًا.'];
    return (
        <ImportWizard
            entity={entity} fields={fields} known={known} roots={categories.filter((c) => !c.parentId).flatMap((c) => [c.name.en, c.name.ar]).filter(Boolean).map((n: string) => n.toLowerCase())} template={template} shape={admin} updates={updates}
            ask={(what, input) => (what === 'import' ? catalog(`${entity}.import`, { ...input, mode: 'upsert' }) : catalog(what, { entity, ...input }))}
            create={admin ? (header, back, done) => <FieldEditor entity={!goods ? 'service' : physical ? 'product_physical' : 'product_digital'} preset={{ label: /\p{Script=Arabic}/u.test(header) ? { en: '', ar: header } : { en: header, ar: '' } }} onCancel={back} onDone={done} /> : undefined}
            onDone={() => { void load(); onDone(); }}
        />
    );
}
