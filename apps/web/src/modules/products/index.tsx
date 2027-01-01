'use client';

/** Products and services: what is sold, where it lies, who ordered it and who supplies it. */
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Loading, Row, Section, Tab, useApi, useWords } from '../kit';
import { messageOf } from '../messages';
import { Insights, Purchases, Suppliers } from '../purchasing';
import { useSettings } from '../shared';
import { OrdersTab } from './orders';
import { ProceduresTab } from './orders/queues';
import { ProductsTab } from './products';
import { ServicesTab } from './services';
import { SettingsTab } from './settings';
import { Stock } from './stock';
import { useCatalog } from './store';
import { WarehousesTab } from './warehouses';

export default function Products() {
    const { lang } = useWords();
    const { currency } = useSettings();
    // Read by the router: while a link is being followed, the window still shows the old address.
    const search = useSearchParams();
    const [linked] = useState(() => search.get('order'));
    const { data, error, reload } = useApi<Row>('/api/stock');
    const { options, ready, error: failed, load } = useCatalog();
    // Another workspace, or a colleague, may have changed it since the last visit.
    useEffect(() => { void load(); }, [load]);
    const { sellsProducts = true, sellsServices = true, sellsPhysical = true, takesOrders = true } = options.profile ?? {};
    const goods = sellsProducts && sellsPhysical;
    const tabs: Tab[] = [
        ...(sellsProducts ? [{ key: 'products', label: ['Products', 'المنتجات'] as const }] : []), ...(sellsServices ? [{ key: 'services', label: ['Services', 'الخدمات'] as const }] : []),
        ...(goods ? [{ key: 'warehouses', label: ['Warehouses', 'المستودعات'] as const }, { key: 'stock', label: ['Stock', 'المخزون'] as const }] : []), ...(takesOrders ? [{ key: 'orders', label: ['Orders', 'الطلبات'] as const }, { key: 'procedures', label: ['Fulfilment', 'التجهيز'] as const }] : []),
        ...(goods ? [{ key: 'purchases', label: ['Purchases', 'المشتريات'] as const, admin: true }, { key: 'suppliers', label: ['Suppliers', 'الموردون'] as const, admin: true }, { key: 'insights', label: ['Insights', 'التحليل'] as const, admin: true }] : []),
        { key: 'settings', label: ['Settings', 'الإعدادات'] },
    ];
    return (
        <Section module="products" wide={['products', 'orders']} tabs={tabs} start={linked ? 'orders' : undefined}>
            {(tab, go) => {
                const own = ['products', 'services', 'warehouses', 'settings', 'orders', 'procedures'].includes(tab);
                if (own && !ready) return <Loading error={failed ? messageOf(failed, lang) : null} reload={() => void load()} />;
                return (
                    <>
                        {tab === 'products' && <ProductsTab go={go} onStock={reload} />}
                        {tab === 'services' && <ServicesTab />}
                        {tab === 'warehouses' && <WarehousesTab onStock={reload} />}
                        {tab === 'settings' && <SettingsTab />}
                        {tab === 'stock' && (data ? <Stock levels={data.levels} variants={data.variants} reload={reload} /> : <Loading error={error} reload={reload} />)}
                        {tab === 'orders' && <OrdersTab onStock={reload} />}
                        {tab === 'procedures' && <ProceduresTab onStock={reload} />}
                        {tab === 'purchases' && <Purchases currency={currency} onStock={reload} />}
                        {tab === 'suppliers' && <Suppliers />}
                        {tab === 'insights' && <Insights go={go} />}
                    </>
                );
            }}
        </Section>
    );
}
