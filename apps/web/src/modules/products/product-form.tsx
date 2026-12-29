'use client';

/** Adding or changing something that is sold as goods or as a file, and something that is done for a customer. */
import { useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { useModalStore } from '@stores/useModalStore';
import { FieldBox, Option, Picker, Row, useIsAdmin, useWords, Words } from '../kit';
import { FieldInput, isAsked, Values } from './fields';
import { CatalogForm, Special, useDefs } from './form';
import { activePlaces, onlyBin, PlaceFields } from './stock';
import { catalog, Def, useCatalog } from './store';

/** The code, checked while it is typed. The save asks again. */
export function SkuInput({ def, value, set, error, except }: { def: Def; value: string; set: (key: string, value: unknown) => void; error?: string; except: { excludeId?: string; excludeVariantId?: string } }) {
    const { tr } = useWords();
    const [taken, setTaken] = useState('');
    const typed = value.trim();
    const own = JSON.stringify(except);
    useEffect(() => {
        if (!typed) return;
        let live = true;
        const wait = setTimeout(() => void catalog('product.checkSku', { sku: typed, ...(JSON.parse(own) as object) }).then((r) => live && setTaken(r.available ? '' : typed), () => undefined), 350);
        return () => { live = false; clearTimeout(wait); };
    }, [typed, own]);
    return <FieldInput def={def} value={value} all={{}} error={error || (typed && taken === typed ? tr('Another product already has this code.', 'هذا الكود مستخدم لمنتج آخر.') : undefined)} onChange={(v) => set(def.key, v)} />;
}

const KINDS: readonly Option[] = [['physical', ['Physical: has stock', 'مادي: له مخزون']], ['digital', ['Digital: a file, a course, a license', 'رقمي: ملف أو دورة أو ترخيص']]];
const PERIODS: readonly Option[] = [['lifetime', ['For life', 'مدى الحياة']], ['year', ['A year', 'سنة']], ['month', ['A month', 'شهر']], ['week', ['A week', 'أسبوع']]];

export function ProductForm({ record, onDone, onWarehouse }: { record?: Row; onDone: (product: Row) => void; /** Leads to where a warehouse is added. */ onWarehouse: () => void }) {
    const { tr } = useWords();
    const { options } = useCatalog();
    const admin = useIsAdmin();
    const { close } = useModalStore();
    const [kind, setKind] = useState<string>(record?.kind ?? (options.profile?.sellsPhysical === false ? 'digital' : 'physical'));
    const memory = useRef<Values>({});
    const defs = useDefs(`product_${kind}`);
    const physical = kind === 'physical';
    const all: Row[] = options.warehouses ?? [];
    const open = activePlaces(options);
    const tracked = physical && defs.some((d) => d.key === 'warehouseId' && d.visible);
    const first = open.length === 1 ? open[0].id : '';
    // With no warehouse at all, the first pieces make one by themselves. With closed ones only, somebody has to open one.
    const blocked = tracked && !record && all.length > 0 && !open.length;
    const fixed: Values = record
        ? { limitMode: record.limit?.mode ?? 'unlimited', limitQty: record.limit?.qty ?? '', accessMode: record.access?.mode ?? 'fixed', period: record.access?.period ?? 'lifetime', autoRenew: Boolean(record.access?.autoRenew), supplierId: record.supplierId ?? '' }
        : { warehouseId: first, binId: first && onlyBin(options, first), delivery: 'download_link', limitMode: 'unlimited', limitQty: '', accessMode: 'fixed', period: 'lifetime', autoRenew: false, supplierId: '' };
    const special: Record<string, Special> = {
        sku: (p) => <SkuInput {...p} except={record ? { excludeId: record.id } : {}} />,
        warehouseId: ({ value, set, values, errors }) => <PlaceFields warehouse={value} bin={values.binId ?? ''} held={record && { warehouse: record.warehouseId, bin: record.binId }} optional={Boolean(record && !record.warehouseId)} errors={errors} onChange={(w, b) => { set('warehouseId', w); set('binId', b); }} />,
        binId: () => null,
        deliveryValue: ({ def, value, set, values, error }) => (values.delivery === 'sending_code' ? <p className="text-pretty text-xs text-carbon-500 sm:col-span-2">{tr('Every customer gets a code of their own when they buy.', 'يحصل كل عميل على كود خاص به عند الشراء.')}</p> : <FieldInput def={def} value={value} all={values} error={error} onChange={(v) => set('deliveryValue', v)} />),
    };
    const moved = (v: Values) => !record || v.warehouseId !== (record.warehouseId ?? '') || v.binId !== (record.binId ?? '');
    const check = (v: Values, asked: Def[]): Record<string, string> => ({
        ...(asked.some((d) => d.key === 'warehouseId') && !v.warehouseId && (!record || record.warehouseId) ? { warehouseId: tr('Choose a warehouse.', 'اختر المستودع.') } : {}),
        ...(asked.some((d) => d.key === 'warehouseId') && v.warehouseId && !v.binId && moved(v) ? { binId: tr('Choose a bin for the selected warehouse.', 'اختر رفًا في المستودع المحدد.') } : {}),
        ...(kind === 'digital' && v.limitMode === 'limited' && Number(v.limitQty) < Math.max(1, record?.sold ?? 0) ? { limitQty: record?.sold ? tr(`${record.sold} were already sold.`, `بيع منها ${record.sold} بالفعل.`) : tr('Write 1 or more.', 'اكتب 1 أو أكثر.') } : {}),
    });
    const box = (name: string, label: Words, v: Values, set: (k: string, x: unknown) => void, more: object) => <FieldBox field={{ name, label, half: true, ...more }} value={v[name]} onChange={(x) => set(name, x)} />;
    return (
        <div className="space-y-5">
            {!record && options.profile?.sellsPhysical !== false && <FieldBox field={{ name: 'kind', label: ['Type', 'النوع'], type: 'select', options: KINDS }} value={kind} onChange={(v) => setKind(String(v))} />}
            {blocked && (
                <div className="space-y-3 rounded-lg bg-warning-bg px-3 py-3 text-body-sm text-orange-900 dark:text-orange-200">
                    <p>{tr('No warehouse is in use. Add or open one first, so the product has a place.', 'لا يوجد مستودع نشط. أضف مستودعًا أو فعّل واحدًا أولًا ليكون للمنتج مكان.')}</p>
                    <Button size="sm" variant="secondary" onClick={() => { close(); onWarehouse(); }}>{tr('Open warehouses', 'فتح المستودعات')}</Button>
                </div>
            )}
            <CatalogForm
                key={kind} defs={defs} record={record} fixed={fixed} memory={record ? undefined : memory} special={special} check={check} blocked={blocked}
                skip={[...(record ? ['balance'] : []), ...(all.length ? [] : ['warehouseId', 'binId'])]}
                submit={record ? tr('Save', 'حفظ') : tr('Add', 'إضافة')}
                extra={(v, set, errors) => (
                    <>
                        {record && physical && <p className="text-xs text-carbon-500">{tr(`${record.balance} in stock. The number changes with “Adjust quantity”.`, `المتاح ${record.balance}. يتغير العدد من «تعديل الكمية».`)}</p>}
                        {kind === 'digital' && (
                            <fieldset>
                                <legend className="mb-3 text-xs font-semibold text-carbon-500">{tr('Copies and access', 'النسخ والوصول')}</legend>
                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    {box('limitMode', ['Copies', 'النسخ'], v, set, { type: 'select', options: [['unlimited', ['Unlimited', 'بلا حد']], ['limited', ['Limited', 'محدودة']]] })}
                                    {v.limitMode === 'limited' ? <FieldBox field={{ name: 'limitQty', label: ['How many copies', 'عدد النسخ'], type: 'number', step: '1', half: true }} value={v.limitQty} error={errors.limitQty} onChange={(x) => set('limitQty', x)} /> : <span className="hidden sm:block" />}
                                    {box('accessMode', ['Access', 'الوصول'], v, set, { type: 'select', options: [['fixed', ['For a fixed time', 'لمدة محددة']], ['subscription', ['As a subscription', 'باشتراك']]] })}
                                    {v.accessMode === 'fixed' ? box('period', ['How long', 'المدة'], v, set, { type: 'select', options: PERIODS }) : box('autoRenew', ['Renews by itself', 'يتجدد تلقائيًا'], v, set, { type: 'switch' })}
                                </div>
                            </fieldset>
                        )}
                        {admin && <label className="block space-y-1.5 text-sm font-medium text-carbon-800"><span>{tr('Supplier', 'المورد')}</span><Picker from="suppliers" label={tr('Supplier', 'المورد')} value={v.supplierId} onChange={(id) => set('supplierId', id)} /></label>}
                    </>
                )}
                save={async (body, v) => {
                    if (record && !moved(v)) { delete body.warehouseId; delete body.binId; }
                    // Zero means nobody asked to be warned.
                    if (physical && 'minStock' in body && !body.minStock) body.minStock = null;
                    const more = {
                        ...(kind === 'digital' ? { limit: v.limitMode === 'limited' ? { mode: 'limited', qty: Number(v.limitQty) } : { mode: 'unlimited' }, access: v.accessMode === 'subscription' ? { mode: 'subscription', autoRenew: v.autoRenew } : { mode: 'fixed', period: v.period } } : {}),
                        ...(admin ? { supplierId: v.supplierId || null } : {}),
                    };
                    return record ? catalog('product.update', { id: record.id, ...body, ...more }) : catalog('product.create', { kind, ...body, ...more });
                }}
                onDone={(r) => { close(); onDone(r.product); }}
            />
        </div>
    );
}

export const SERVICE_TYPES: readonly Option[] = [
    ['time', ['Online, by time: a call or a session', 'عن بُعد بالوقت: مكالمة أو جلسة']], ['task', ['Online, by task: a job you deliver', 'عن بُعد بالمهمة: عمل تسلّمه']],
    ['instore', ['In person, at your place', 'حضوريًا في مكانك']], ['onsite', ['In person, at the customer', 'حضوريًا عند العميل']],
];

export function ServiceForm({ record, onDone }: { record?: Row; onDone: (service: Row) => void }) {
    const { tr } = useWords();
    const { close, touch } = useModalStore();
    const [type, setType] = useState<string>(record?.type ?? 'time');
    const memory = useRef<Values>({});
    const defs = useDefs('service');
    // What a type cannot do without, when the workspace took its field off the form.
    const must: Record<string, Row> = { time: { durationMin: record?.durationMin || 60 }, task: { taskType: record?.taskType || null }, instore: { location: record?.location || null }, onsite: {} };
    return (
        <div className="space-y-5">
            <FieldBox field={{ name: 'type', label: ['Kind of service', 'نوع الخدمة'], type: 'select', options: SERVICE_TYPES }} value={type} onChange={(v) => { setType(String(v)); touch(); }} />
            <CatalogForm
                key={type} defs={defs} record={record?.type === type || !record ? record : { ...record, durationMin: 60, maxAttendees: 1, platform: 'google_meet' }} fixed={{ type }} memory={memory} skip={['type']} submit={record ? tr('Save', 'حفظ') : tr('Add', 'إضافة')}
                save={(body, v) => {
                    const hidden = Object.fromEntries(Object.entries(must[type]).filter(([k]) => !defs.some((d) => d.key === k && isAsked(d, v))).map(([k, x]) => [k, x ?? v.name]));
                    return catalog(record ? 'service.update' : 'service.create', { ...(record ? { id: record.id } : {}), type, ...hidden, ...body });
                }}
                onDone={(r) => { close(); onDone(r.service); }}
            />
        </div>
    );
}
