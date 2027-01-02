'use client';

/** Extras a customer can add to what they buy: gift wrap, an engraving, setting it up. */
import { Check, NumberInput } from '@components/Controls';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { useToastStore } from '@stores/useToastStore';
import { Badge, Field, inputClass, Loading, Option, Row, useDialogs, useWords } from '../kit';
import { messageOf } from '../messages';
import { useAction } from './list';
import { catalog, useCatalog } from './store';

export const KINDS: readonly Option[] = [['goods', ['Something extra', 'شيء إضافي']], ['service', ['Work done for them', 'خدمة إضافية']], ['customisation', ['Made their way', 'تخصيص حسب الطلب']]];

export const additionFields: Field[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true },
    { name: 'kind', label: ['Type', 'النوع'], type: 'select', options: KINDS, half: true },
    { name: 'defaultPrice', label: ['Usual price', 'السعر المعتاد'], type: 'number', half: true, hint: ['Empty or 0: free.', 'فارغ أو 0: مجانًا.'] },
    { name: 'scalesWithParent', label: ['One for each piece ordered', 'واحدة لكل قطعة مطلوبة'], type: 'switch', hint: ['Off: once for the whole line.', 'عند الإيقاف: مرة واحدة للبند كله.'] },
    { name: 'asks', label: ['Ask the customer for a text', 'اطلب نصًا من العميل'], type: 'switch', when: (a) => a.kind !== 'customisation' },
    { name: 'askEn', label: ['What to ask, in English', 'السؤال بالإنجليزية'], half: true, when: (a) => a.asks || a.kind === 'customisation' },
    { name: 'askAr', label: ['What to ask, in Arabic', 'السؤال بالعربية'], half: true, when: (a) => a.asks || a.kind === 'customisation' },
    { name: 'captureOptional', label: ['The text is optional', 'النص اختياري'], type: 'switch', when: (a) => a.asks || a.kind === 'customisation' },
    { name: 'createsJob', label: ['Somebody has to be scheduled for it', 'يحتاج تحديد موعد لمن ينفذه'], type: 'switch', when: (a) => a.kind === 'service' },
];
export const additionStart = (a?: Row): Row => (a ? { ...a, asks: a.capture === 'text', askEn: a.captureLabel?.en, askAr: a.captureLabel?.ar } : { scalesWithParent: true });
/** The answers of the window, as the server keeps them. */
export const additionBody = (b: Row): Row => {
    const asks = Boolean(b.asks) || b.kind === 'customisation';
    return { name: b.name, kind: b.kind, defaultPrice: b.defaultPrice ?? 0, scalesWithParent: Boolean(b.scalesWithParent), createsJob: b.kind === 'service' && Boolean(b.createsJob), capture: asks ? 'text' : 'none', captureLabel: asks && (b.askEn || b.askAr) ? { en: b.askEn ?? '', ar: b.askAr ?? '' } : null, captureOptional: asks && Boolean(b.captureOptional) };
};

function ItemAdditions({ noun, item, onNew }: { noun: string; item: Row; onNew: () => void }) {
    const { tr, lang, money, label } = useWords();
    const { additions, options, load } = useCatalog();
    const { close, leave, touch } = useModalStore();
    const show = useToastStore((s) => s.show);
    const { data, error, reload } = useAction('addition.forItem', { refType: noun, refId: item.id });
    const [picked, setPicked] = useState<Row[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    if (!data) return <Loading error={error} reload={reload} />;
    const held: Row[] = data.items.map((o: Row) => ({ additionId: o.additionId, price: o.priceInherited ? '' : String(o.price), required: o.required, maxQty: o.ownMaxQty }));
    const now = picked ?? held;
    const change = (next: Row[]) => { setPicked(next); touch(); };
    const set = (id: string, more: Row) => change(now.map((o) => (o.additionId === id ? { ...o, ...more } : o)));
    // One that was switched off is shown only where it is already offered.
    const shown = additions.filter((a) => a.status === 'active' || held.some((o) => o.additionId === a.id));
    const save = async () => {
        setBusy(true);
        setProblem('');
        try {
            await catalog('addition.setForItem', { refType: noun, refId: item.id, additions: now.map((o) => ({ ...o, price: o.price === '' ? null : Number(o.price) })) });
            void load('additions');
            close();
            show(tr('Add-ons saved.', 'تم حفظ الإضافات.'));
        } catch (e) { setProblem(messageOf(e, lang)); setBusy(false); }
    };
    return (
        <div className="space-y-5">
            <p className="text-pretty text-body-sm text-carbon-600">{tr('What a customer can add when they order this. Prices are for this item only.', 'ما يمكن للعميل إضافته عند طلب هذا العنصر. الأسعار هنا لهذا العنصر فقط.')}</p>
            {!shown.length ? <p className="text-body-sm text-carbon-500">{tr('No add-ons yet.', 'لا توجد إضافات بعد.')}</p> : (
                <ul className="divide-y divide-carbon-100">
                    {shown.map((a) => {
                        const on = now.find((o) => o.additionId === a.id);
                        return (
                            <li key={a.id} className="space-y-2 py-3">
                                <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-carbon-900">
                                    <Check type="checkbox" className="shrink-0" checked={Boolean(on)} aria-label={a.name} onChange={() => change(on ? now.filter((o) => o.additionId !== a.id) : [...now, { additionId: a.id, price: '', required: false, maxQty: null }])} />
                                    <span dir="auto" className="min-w-0 flex-1">{a.name}</span><Badge>{label(KINDS, a.kind)}</Badge>
                                </label>
                                {on && (
                                    <div className="flex flex-wrap items-center gap-3 ps-6.5 text-body-sm">
                                        <label className="flex items-center gap-2 text-carbon-600">{tr('Price here', 'السعر هنا')}<NumberInput min={0} step="any" aria-label={`${tr('Price here', 'السعر هنا')} ${a.name}`} placeholder={a.defaultPrice ? money(a.defaultPrice, options.currency) : tr('Free', 'مجانًا')} value={on.price} onChange={(e) => set(a.id, { price: e.target.value })} className={cn(inputClass, 'h-9 w-32')} /></label>
                                        <span className="text-xs text-carbon-500">{on.price === '' ? tr('As usual', 'السعر المعتاد') : Number(on.price) === 0 ? tr('Free', 'مجانًا') : ''}</span>
                                        <label className="flex items-center gap-2 text-carbon-600"><Check type="checkbox" checked={on.required} aria-label={`${tr('Always included', 'إلزامية')} ${a.name}`} onChange={(e) => set(a.id, { required: e.target.checked })} />{tr('Always included', 'إلزامية')}</label>
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            {problem && <p role="alert" className="text-body-sm text-error">{problem}</p>}
            <div className="form-foot flex flex-wrap items-center justify-end gap-2">
                <Button variant="secondary" size="sm" className="me-auto" disabled={picked !== null} title={picked ? tr('Save your changes first.', 'احفظ تغييراتك أولًا.') : undefined} onClick={onNew}>{tr('New add-on', 'إضافة جديدة')}</Button>
                <Button variant="ghost" onClick={leave}>{tr('Cancel', 'إلغاء')}</Button>
                <Button loading={busy} disabled={JSON.stringify(now) === JSON.stringify(held)} onClick={() => void save()}>{tr('Save', 'حفظ')}</Button>
            </div>
        </div>
    );
}

/** Opens the add-ons of one product, service or variation. */
export function useItemAdditions() {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const load = useCatalog((s) => s.load);
    const open = (noun: 'product' | 'service' | 'variant', item: Row): void =>
        dialogs.open(`${tr('Add-ons of', 'إضافات')} ${item.name}`, <ItemAdditions noun={noun} item={item} onNew={() => dialogs.form(tr('New add-on', 'إضافة جديدة'), {
            fields: additionFields, initial: additionStart(), save: async (body) => { await catalog('addition.create', additionBody(body)); await load('additions'); }, onDone: () => open(noun, item),
        })} />);
    return open;
}
