'use client';

/** The lines of the files a list is saved as. The names of the columns never change, so a file can be read back. */
import type { Row } from '../kit';
import { Def, useCatalog, useTree } from './store';

const yes = (v: unknown): string => (v ? 'true' : 'false');
const extra = (defs: Def[]) => {
    const own = [...new Map(defs.filter((d) => d.tier === 'custom').map((d) => [d.key, d])).values()];
    return { head: own.map((d) => d.key), cells: (r: Row) => own.map((d) => { const v = r.customFields?.[d.key]; return Array.isArray(v) ? v.join('|') : typeof v === 'boolean' ? yes(v) : v; }) };
};

export function useFiles() {
    const { tags, options } = useCatalog();
    const tree = useTree();
    const filed = (r: Row) => [tree.filePath(r.categoryId), (r.tags ?? []).map((id: string) => tags.find((t) => t.id === id)?.name).filter(Boolean).join('|')];
    return {
        products: (items: Row[], defs: Def[]): unknown[][] => {
            const own = extra(defs);
            return [
                ['sku', 'name', 'kind', 'categoryPath', 'tags', 'description', 'price', 'cost', 'taxRate', 'currency', 'uom', 'balance', 'minStock', 'stockStatus', 'warehouseCode', 'bin', 'barcode', 'dtype', 'delivery', 'deliveryValue', 'sold', 'imageUrl', 'status', 'updatedAt', ...own.head],
                ...items.map((p) => [p.sku, p.name, p.kind, ...filed(p), p.description, p.price, p.cost, p.taxRate, p.currency, p.uom, p.balance, p.minStock, p.stockStatus, p.warehouseCode, p.bin, p.barcode, p.dtype, p.delivery, p.deliveryValue, p.sold, p.imageUrl, p.status, p.updatedAt, ...own.cells(p)]),
            ];
        },
        services: (items: Row[], defs: Def[]): unknown[][] => {
            const own = extra(defs);
            return [
                ['name', 'category', 'categoryPath', 'tags', 'type', 'description', 'durationMin', 'maxAttendees', 'platform', 'taskType', 'location', 'availableTime', 'clientLocationRequired', 'employee', 'price', 'cost', 'currency', 'status', 'updatedAt', ...own.head],
                ...items.map((s) => [s.name, s.cat, ...filed(s), s.type, s.description, s.durationMin, s.maxAttendees, s.platform, s.taskType, s.location, s.availableTime, s.type === 'onsite' ? yes(s.clientLocationRequired) : '', s.employeeName, s.price, s.cost, s.currency, s.status, s.updatedAt, ...own.cells(s)]),
            ];
        },
        warehouses: (items: Row[], defs: Def[]): unknown[][] => {
            const own = extra(defs);
            return [
                ['code', 'name', 'address', 'manager', 'contact', 'status', 'skuCount', 'totalQty', 'lowStockCount', 'outOfStockCount', ...own.head],
                ...items.map((w) => [w.code, w.name, w.address, w.managerName, w.contact, w.status, w.skuCount, w.totalQty, w.lowStockCount, w.outOfStockCount, ...own.cells(w)]),
            ];
        },
        variants: (items: Row[], product: Row): unknown[][] => {
            const axes = [...new Set(items.flatMap((v) => Object.keys(v.options)))];
            const own = [...new Set(items.flatMap((v) => Object.keys(v.customFields ?? {})))];
            return [
                ['sku', 'variantOf', 'productName', 'price', 'cost', 'effectivePrice', 'currency', 'balance', 'minStock', 'stockStatus', 'warehouseCode', 'bin', 'barcode', 'status', 'updatedAt', ...axes, ...own],
                ...items.map((v) => [v.sku, product.sku, product.name, v.price, v.cost, v.effectivePrice, v.currency ?? options.currency, v.balance, v.minStock, v.stockStatus, v.warehouseCode, v.bin, v.barcode, v.status, v.updatedAt, ...axes.map((a) => v.options[a]), ...own.map((k) => v.customFields?.[k])]),
            ];
        },
    };
}
