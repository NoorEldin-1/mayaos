'use client';

/** What goes on paper: the list somebody walks the shelves with, and a label for each box. */
import { NumberInput } from '@components/Controls';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { inputClass, Loading, Row, useRun, useWords } from '../../kit';
import { PrintButton } from '../../paper';
import { useAction } from '../list';
import { orders, useCatalog } from '../store';
import { placeOf } from '../table';

const LIST = 'h1{font-size:22px;margin:0}td.q,th.q{text-align:center;width:60px}td.t{width:36px}td.t span{display:inline-block;width:16px;height:16px;border:1.5px solid #141414}';
const LABEL = '@page{size:100mm 150mm;margin:4mm}body{padding:0;max-width:none;font-size:13px}.label{break-after:page;height:138mm;display:flex;flex-direction:column;gap:3mm}.label:last-child{break-after:auto}.label h1{font-size:22px;margin:0}.label img{width:42mm;height:42mm}.label .code{font:700 18px monospace;letter-spacing:2px}.label p{margin:0}.label .big{font-size:17px;font-weight:700}';

/** In the order somebody walks: by warehouse, then by bin, with bin 9 before bin 10. */
export function PickingList({ order }: { order: Row }) {
    const { tr, moment, num } = useWords();
    const { options } = useCatalog();
    const from = (options.warehouses ?? []).find((w: Row) => w.id === order.warehouseId);
    const goods: Row[] = order.lines.filter((l: Row) => l.lineKind === 'physical').sort((a: Row, b: Row) => placeOf(a.warehouseCode, a.bin).localeCompare(placeOf(b.warehouseCode, b.bin), 'en', { numeric: true }));
    const rest: Row[] = order.lines.filter((l: Row) => l.lineKind !== 'physical');
    return (
        <div className="space-y-5">
            <div id="picking-list">
                <header className="flex flex-wrap justify-between gap-4">
                    <div><h1 className="font-display text-xl font-bold">{tr('Picking list', 'قائمة التجهيز')} <span dir="ltr">{order.orderNumber}</span></h1><p dir="auto" className="text-body-sm text-carbon-600">{order.customerName}</p></div>
                    <dl className="grid grid-cols-[auto_auto] gap-x-4 text-body-sm"><dt className="text-carbon-500">{tr('Placed', 'التاريخ')}</dt><dd>{moment(order.placedAt)}</dd>{from && <><dt className="text-carbon-500">{tr('Send from', 'الصرف من')}</dt><dd dir="auto">{from.code} · {from.name}</dd></>}</dl>
                </header>
                <table className="mt-5 w-full text-body-sm">
                    <thead><tr className="border-b border-carbon-200 text-xs text-carbon-500"><th className="t w-8" /><th className="py-2 text-start font-medium">{tr('Place', 'المكان')}</th><th className="px-2 py-2 text-start font-medium">{tr('Item', 'الصنف')}</th><th className="q py-2 text-center font-medium">{tr('Qty', 'الكمية')}</th></tr></thead>
                    <tbody>{goods.map((l) => <tr key={l.id} className="border-b border-carbon-100"><td className="t py-2"><span className="inline-block size-4 rounded-sm border border-carbon-400" aria-hidden /></td><td dir="ltr" className="py-2 font-mono text-xs">{placeOf(l.warehouseCode, l.bin) || '—'}</td><td dir="auto" className="px-2 py-2"><b className="font-medium">{l.name}</b>{l.sku && <span dir="ltr" className="block text-xs text-carbon-500">{l.sku}</span>}{l.captureText && <span className="block text-xs">“{l.captureText}”</span>}</td><td className="q py-2 text-center font-bold tabular-nums">{num(l.qty)}</td></tr>)}</tbody>
                </table>
                {rest.length > 0 && <div className="mt-5 text-body-sm"><h3 className="text-xs font-semibold text-carbon-500">{tr('Also on this order', 'أيضًا على هذا الطلب')}</h3><ul className="mt-1 space-y-1">{rest.map((l) => <li key={l.id} dir="auto">{num(l.qty)} × {l.name}{l.captureText && ` — “${l.captureText}”`}</li>)}</ul></div>}
                {order.notes && <p dir="auto" className="mt-5 whitespace-pre-wrap text-body-sm">{order.notes}</p>}
            </div>
            <div className="flex justify-end"><PrintButton id="picking-list" title={`${tr('Picking list', 'قائمة التجهيز')} ${order.orderNumber}`} css={LIST} /></div>
        </div>
    );
}

export function Labels({ id, count, canChange, onDone }: { id: string; count: number; canChange: boolean; onDone: () => void }) {
    const { tr, num } = useWords();
    const { busy, run } = useRun();
    const [boxes, setBoxes] = useState(String(count || 1));
    const { data, error, reload } = useAction('order.labels', { id });
    useEffect(() => { if (data?.count) setBoxes(String(data.count)); }, [data?.count]);
    if (!data) return <Loading error={error} reload={reload} />;
    const make = () => void run('labels', () => orders('order.setParcels', { id, count: Number(boxes) })).then((r) => { if (r) { reload(); onDone(); } });
    return (
        <div className="space-y-5">
            {canChange && (
                <form onSubmit={(e) => { e.preventDefault(); make(); }} className="flex flex-wrap items-end gap-2">
                    <label className="text-sm font-medium text-carbon-800">{tr('Parcels', 'عدد الطرود')}<NumberInput required min={1} max={200} step={1} value={boxes} onChange={(e) => setBoxes(e.target.value)} className={cn(inputClass, 'mt-1.5 h-10 w-28')} /></label>
                    <Button type="submit" variant={data.count ? 'secondary' : 'primary'} loading={busy === 'labels'}>{data.count ? tr('Make new labels', 'إنشاء ملصقات جديدة') : tr('Make labels', 'إنشاء الملصقات')}</Button>
                    {data.count > 0 && <p className="basis-full text-xs text-carbon-500">{tr('New labels end the old ones. A box that was already packed stays packed.', 'الملصقات الجديدة تُنهي القديمة. الطرد الذي غُلّف يبقى مغلّفًا.')}</p>}
                </form>
            )}
            {!data.count ? <p className="text-body-sm text-carbon-500">{tr('This order has no labels yet.', 'لا توجد ملصقات لهذا الطلب بعد.')}</p> : (
                <>
                    <div id="labels" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {data.labels.map((l: Row) => (
                            <section key={l.token} className="label rounded-xl border border-carbon-200 bg-white p-4 text-carbon-900 dark:bg-white dark:text-black">
                                <h1 dir="ltr" className="font-display text-lg font-bold rtl:text-right">{data.orderNumber}</h1>
                                <p className="big text-body-sm font-semibold">{tr(`Parcel ${num(l.parcelNo)} of ${num(data.count)}`, `الطرد ${num(l.parcelNo)} من ${num(data.count)}`)}</p>
                                <p dir="auto" className="big text-body-sm font-semibold [overflow-wrap:anywhere]">{data.customerName}</p>
                                {data.customerPhone && <p dir="ltr" className="text-body-sm rtl:text-right">{data.customerPhone}</p>}
                                {data.customerAddress && <p dir="auto" className="whitespace-pre-wrap text-body-sm">{data.customerAddress}</p>}
                                {data.warehouse && <p dir="auto" className="text-xs">{tr('From', 'من')} {data.warehouse.code} · {data.warehouse.name}</p>}
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={l.qr} alt="" className="mt-2 size-28" />
                                <p dir="ltr" className="code font-mono text-xs font-bold tracking-wider rtl:text-right">{l.token}</p>
                            </section>
                        ))}
                    </div>
                    <div className="flex justify-end"><PrintButton id="labels" title={`${tr('Labels', 'ملصقات')} ${data.orderNumber}`} css={LABEL} /></div>
                </>
            )}
        </div>
    );
}
