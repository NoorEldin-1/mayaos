'use client';

/** One field of the forms: its name, its type, its choices and where it is seen. */
import { Plus, Trash2 } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { Field, FieldBox, inputClass, Row, useWords, Words } from '../kit';
import { messageOf } from '../messages';
import { catalog, Choice, Def, refusal, useCatalog } from './store';
import { TYPES, useFieldWords } from './words';

const CREATABLE = ['text', 'textarea', 'number', 'decimal', 'currency', 'boolean', 'date', 'select', 'multi_select', 'url', 'email'];
const CHOICE = ['select', 'multi_select'];
/** The same key the server would make: letters and digits of any language, joined by "_". */
const keyOf = (label: string): string => [...label.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '')].slice(0, 48).join('');
const freshKey = (label: string, taken: string[]): string => {
    const base = keyOf(label) || 'option';
    let key = base;
    for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
    return key;
};

/** With `onCancel` it is a part of another window, and leaves that one open. */
export function FieldEditor({ entity, field, preset = {}, onDone, onCancel }: { entity: string; field?: Def; preset?: Partial<Def>; onDone: (key: string) => void; onCancel?: () => void }) {
    const { tr, say, lang } = useWords();
    const { label: nameOf, group } = useFieldWords();
    const { close, leave, touch } = useModalStore();
    const load = useCatalog((s) => s.load);
    const start = { type: 'text', visible: true, showInTable: false, isFilterable: false, isSearchable: false, required: false, knowledgeIndexed: false, isVariantAxis: false, ...preset, ...field };
    const [v, setV] = useState<Row>({ ...start, en: (field ?? preset).label?.en ?? '', ar: (field ?? preset).label?.ar ?? '', helpEn: field?.helpText?.en ?? '', helpAr: field?.helpText?.ar ?? '', key: field?.key ?? '' });
    const [options, setOptions] = useState<(Choice & { fresh?: boolean })[]>(field?.options ?? (CHOICE.includes(start.type) ? [{ value: '', label: { en: '', ar: '' }, archived: false, fresh: true }] : []));
    const [keyTyped, setKeyTyped] = useState(false);
    const [keyTaken, setKeyTaken] = useState('');
    const [cost, setCost] = useState<Row | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const tier = field?.tier ?? 'custom';
    const own = tier === 'custom';
    const set = (change: Row) => { touch(); setV((s) => ({ ...s, ...change })); };
    const key = field ? field.key : keyTyped ? v.key : keyOf(v.en || v.ar);
    const choice = CHOICE.includes(v.type);

    useEffect(() => {
        if (field || !key) return;
        let live = true;
        const wait = setTimeout(() => void catalog('fields.checkKey', { entityType: entity, key }).then((r) => live && setKeyTaken(r.available ? '' : key), () => undefined), 350);
        return () => { live = false; clearTimeout(wait); };
    }, [field, key, entity]);
    useEffect(() => {
        if (!field || v.type === field.type) { setCost(null); return; }
        let live = true;
        void catalog('fields.usage', { id: field.id, targetType: v.type }).then((r) => live && setCost(r), () => undefined);
        return () => { live = false; };
    }, [field, v.type]);
    const lost = cost ? (cost.conversion === 'unsafe' ? cost.populatedCount > 0 || !CREATABLE.includes(v.type) : cost.unconvertible > 0) : false;

    const setOption = (at: number, change: Partial<Choice>) => { touch(); setOptions((s) => s.map((o, i) => (i === at ? { ...o, ...change } : o))); };
    const save = async (e: FormEvent) => {
        e.preventDefault();
        if (busy) return;
        const named = options.filter((o) => o.label.en.trim() || o.label.ar.trim());
        if (own && !v.en.trim() && !v.ar.trim()) return setError(tr('Write a name in one of the languages.', 'اكتب اسمًا بإحدى اللغتين.'));
        if (own && choice && !named.some((o) => !o.archived)) return setError(tr('A choice field needs at least one choice.', 'حقل الاختيار يحتاج اختيارًا واحدًا على الأقل.'));
        const taken = options.filter((o) => !o.fresh).map((o) => o.value);
        const kept = named.map(({ fresh, ...o }) => {
            if (!fresh) return o;
            const value = freshKey(o.label.en || o.label.ar, taken);
            taken.push(value);
            return { ...o, value };
        });
        const seen = { showInTable: v.showInTable, isFilterable: v.isFilterable, isSearchable: v.isSearchable };
        const usual = { label: { en: v.en, ar: v.ar }, visible: v.visible, required: v.required };
        const mine = { type: v.type, isVariantAxis: v.type === 'select' && v.isVariantAxis, knowledgeIndexed: v.knowledgeIndexed, ...(choice ? { options: kept } : {}) };
        const helpText = { en: v.helpEn, ar: v.helpAr };
        setBusy(true);
        setError('');
        try {
            // What belongs to the platform is refused if it is even mentioned.
            if (field) await catalog('fields.update', { id: field.id, helpText, ...seen, ...(tier === 'system' ? {} : usual), ...(own ? mine : {}) });
            const made = field ? null : await catalog('fields.create', { entityType: entity, key, helpText, ...seen, ...usual, ...mine });
            await load('fields');
            if (!onCancel) close();
            onDone(made?.field?.key ?? key);
        } catch (problem) {
            if (refusal(problem).reason_code === 'field_key_duplicate') setKeyTaken(key);
            setError(messageOf(problem, lang));
            setBusy(false);
        }
    };
    const text = (name: string, label: Words, more: Partial<Field> = {}) => <FieldBox field={{ name, label, half: true, ...more }} value={v[name]} onChange={(x) => set({ [name]: x })} />;
    const toggle = (name: string, label: Words, hint?: Words) => <FieldBox field={{ name, label, type: 'switch', hint }} value={v[name]} onChange={(x) => set({ [name]: x })} />;
    return (
        <form onSubmit={(e) => void save(e)} noValidate className="space-y-5">
            {!own && <p className="rounded-lg bg-carbon-50 px-3 py-2 text-xs text-carbon-600">{tier === 'system' ? tr(`“${nameOf(field!)}” belongs to the platform. Only where it is seen can change.`, `«${nameOf(field!)}» من حقول المنصة. يمكن تغيير أماكن ظهوره فقط.`) : tr('Built-in field: it can be renamed and hidden, but not removed.', 'حقل أساسي: يمكن تغيير اسمه وإخفاؤه، ولا يمكن حذفه.')}</p>}
            {tier !== 'system' && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{text('en', ['Name in English', 'الاسم بالإنجليزية'], own ? {} : { hint: ['Empty: the usual name.', 'فارغ: الاسم المعتاد.'] })}{text('ar', ['Name in Arabic', 'الاسم بالعربية'])}</div>}
            {own && (
                <FieldBox
                    field={{ name: 'type', label: ['Type', 'النوع'], type: 'select', options: CREATABLE.map((t) => [t, TYPES[t]] as const) }} value={v.type}
                    onChange={(type) => { set({ type }); if (CHOICE.includes(String(type)) && !options.length) setOptions([{ value: '', label: { en: '', ar: '' }, archived: false, fresh: true }]); }}
                    error={lost ? tr(`${cost!.conversion === 'unsafe' ? cost!.populatedCount : cost!.unconvertible} saved values would be lost${cost!.samples.length ? ` (${cost!.samples.join(', ')})` : ''}. Make a new field instead.`, `ستضيع ${cost!.conversion === 'unsafe' ? cost!.populatedCount : cost!.unconvertible} قيمة محفوظة${cost!.samples.length ? ` (${cost!.samples.join('، ')})` : ''}. أنشئ حقلًا جديدًا بدلًا من ذلك.`) : undefined}
                />
            )}
            {cost && !lost && cost.populatedCount > 0 && <p className="text-xs text-carbon-500">{tr(`All ${cost.populatedCount} saved values fit the new type.`, `كل القيم المحفوظة (${cost.populatedCount}) تناسب النوع الجديد.`)}</p>}
            {own && choice && (
                <fieldset className="space-y-2">
                    <legend className="mb-2 text-sm font-medium text-carbon-800">{tr('Choices', 'الاختيارات')}</legend>
                    {options.map((o, i) => (
                        <div key={o.value || `new-${i}`} className={cn('flex items-center gap-2', o.archived && 'opacity-50')}>
                            <input dir="ltr" aria-label={`${tr('Choice in English', 'الاختيار بالإنجليزية')} ${i + 1}`} placeholder="English" value={o.label.en} onChange={(e) => setOption(i, { label: { ...o.label, en: e.target.value } })} className={cn(inputClass, 'h-10')} />
                            <input dir="rtl" aria-label={`${tr('Choice in Arabic', 'الاختيار بالعربية')} ${i + 1}`} placeholder="العربية" value={o.label.ar} onChange={(e) => setOption(i, { label: { ...o.label, ar: e.target.value } })} className={cn(inputClass, 'h-10')} />
                            {o.archived
                                ? <Button type="button" size="sm" variant="secondary" onClick={() => setOption(i, { archived: false })}>{tr('Bring back', 'إرجاع')}</Button>
                                // A choice that records already use is put away, not forgotten.
                                : <Button type="button" variant="ghost" className="px-2.5" aria-label={`${tr('Remove choice', 'إزالة الاختيار')} ${i + 1}`} onClick={() => (o.fresh ? setOptions((s) => s.filter((_, n) => n !== i)) : setOption(i, { archived: true }))}><Trash2 size={16} /></Button>}
                        </div>
                    ))}
                    <Button type="button" size="sm" variant="secondary" onClick={() => setOptions((s) => [...s, { value: '', label: { en: '', ar: '' }, archived: false, fresh: true }])}><Plus size={14} />{tr('Add a choice', 'إضافة اختيار')}</Button>
                </fieldset>
            )}
            {own && (
                <div className="space-y-1.5">
                    <label className="block space-y-1.5 text-sm font-medium text-carbon-800"><span>{tr('Name in files', 'الاسم في الملفات')}</span><input dir="auto" disabled={Boolean(field)} value={key} onChange={(e) => { setKeyTyped(true); set({ key: e.target.value }); }} className={cn(inputClass, 'h-10 font-mono font-normal')} /></label>
                    <p className={cn('text-xs', keyTaken && keyTaken === key ? 'text-error' : 'text-carbon-500')}>{keyTaken && keyTaken === key ? tr('Another field already has this key.', 'هذا الاسم مستخدم لحقل آخر.') : field ? tr('It cannot change: every value is filed under it.', 'لا يتغير لأن القيم محفوظة تحته.') : tr('The heading of its column when you import and export. It cannot change later.', 'عنوان العمود عند الاستيراد والتصدير، ولا يتغير بعد الحفظ.')}</p>
                </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{text('helpEn', ['Help text in English', 'نص المساعدة بالإنجليزية'])}{text('helpAr', ['Help text in Arabic', 'نص المساعدة بالعربية'])}</div>
            <div className="space-y-3">
                {tier !== 'system' && toggle('visible', ['Show it on forms', 'إظهاره في النماذج'], field?.linkedWith.length ? [`Shown and hidden together with ${field.linkedWith.map((k) => nameOf({ key: k, tier: 'core', label: { en: '', ar: '' } })).join(', ')}.`, `يظهر ويختفي مع ${field.linkedWith.map((k) => nameOf({ key: k, tier: 'core', label: { en: '', ar: '' } })).join('، ')}.`] : undefined)}
                {tier !== 'system' && v.type !== 'boolean' && toggle('required', ['Required', 'إجباري'], ['Imports are not blocked by it.', 'لا يمنع الاستيراد من الملفات.'])}
                {toggle('showInTable', ['Show it in the table', 'إظهاره في الجدول'])}
                {['select', 'multi_select', 'boolean', 'reference', 'category', 'tags'].includes(v.type) && toggle('isFilterable', ['Filter by it', 'الفلترة به'])}
                {['text', 'textarea', 'url', 'email'].includes(v.type) && toggle('isSearchable', ['Search in it', 'البحث فيه'])}
                {own && toggle('knowledgeIndexed', ['Share it with the AI assistant', 'مشاركته مع المساعد الذكي'], ['The assistant may tell customers what is written here.', 'قد يخبر المساعد العملاء بما يُكتب هنا.'])}
                {own && entity === 'product_physical' && v.type === 'select' && toggle('isVariantAxis', ['Products can differ by it (variations)', 'يميز أشكال المنتج'], ['Such as size or colour.', 'مثل المقاس أو اللون.'])}
            </div>
            {error && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-body-sm text-red-800 dark:text-red-300">{error}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
                {field && <span className="me-auto text-xs text-carbon-500">{group(field.group)} · {say(TYPES[field.type] ?? [field.type, field.type])}</span>}
                <Button type="button" variant="ghost" onClick={onCancel ?? leave}>{tr('Cancel', 'إلغاء')}</Button>
                <Button type="submit" loading={busy} disabled={lost || Boolean(own && !field && keyTaken && keyTaken === key)}>{tr('Save', 'حفظ')}</Button>
            </div>
        </form>
    );
}
