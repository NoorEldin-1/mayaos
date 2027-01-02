'use client';

import { BriefcaseBusiness, CircleCheck, MapPin, Video } from 'lucide-react';
import KpiCard from '@components/UI/KpiCard';
import { useModalStore } from '@stores/useModalStore';
import { CatalogImport } from '../import/catalog';
import { Badge, Option, Row, useRun, useWords } from '../kit';
import { useItemAdditions } from './additions';
import { useFiles } from './files';
import { useDefs } from './form';
import { CatalogList } from './list';
import { ServiceForm } from './product-form';
import { useCatalog } from './store';
import { StateBadge } from './table';
import { useFieldWords } from './words';

const SORTS: readonly Option[] = [['updatedAt', ['Last updated', 'آخر تحديث']], ['name', ['Name', 'الاسم']], ['price', ['Price', 'السعر']]];

export function ServicesTab() {
    const { tr, num, money } = useWords();
    const { open } = useModalStore();
    const { notice } = useRun();
    const { load } = useCatalog();
    const { own } = useFieldWords();
    const files = useFiles();
    const additions = useItemAdditions();
    const defs = useDefs('service');
    const edit = (reload: () => void, record?: Row) => open(record ? tr('Edit the service', 'تعديل الخدمة') : tr('Add a service', 'إضافة خدمة'), <ServiceForm record={record} onDone={(s) => { reload(); notice(record ? tr(`${s.name} was saved.`, `تم حفظ «${s.name}».`) : tr(`${s.name} was added.`, `تمت إضافة «${s.name}».`)); }} />, 'wide');
    /** What matters most about each type, in a few words. */
    const detail = (s: Row): string => (s.type === 'time' ? tr(`${s.durationMin} min`, `${s.durationMin} دقيقة`) : s.type === 'task' ? s.taskType : s.type === 'instore' ? s.location : s.clientLocationRequired ? tr('At the customer', 'عند العميل') : tr('Flexible place', 'مكان مرن'));
    return (
        <CatalogList
            noun="service" file="services" defs={defs} sorts={SORTS} start={{ sort: 'updatedAt', dir: 'desc' }} hint={tr('Name or description', 'الاسم أو الوصف')} hide={['cat']}
            add={tr('Add a service', 'إضافة خدمة')} onAdd={(reload) => edit(reload)} onImport={(reload) => open(tr('Import services', 'استيراد الخدمات'), <CatalogImport entity="service" onDone={reload} />, true)} canStatus onChanged={() => void load('categories', 'tags')} lines={(items) => files.services(items, defs)}
            empty={tr('No services yet. Add what you do for customers: sessions, jobs or visits.', 'لا توجد خدمات بعد. أضف ما تقدمه للعملاء: جلسات أو أعمال أو زيارات.')}
            deleteText={(name) => tr(`Delete “${name}”? Past orders keep it, but it can no longer be sold.`, `هل تريد حذف «${name}»؟ تبقى في الطلبات السابقة ولا يمكن بيعها بعد ذلك.`)}
            kpis={(k) => (
                <>
                    <KpiCard accent="neutral" icon={BriefcaseBusiness} label={tr('Services', 'الخدمات')} value={num(k.totalServices)} />
                    <KpiCard accent="neutral" icon={Video} label={tr('Online', 'عن بُعد')} value={num(k.onlineCount)} />
                    <KpiCard accent="neutral" icon={MapPin} label={tr('In person', 'حضوريًا')} value={num(k.offlineCount)} />
                    <KpiCard accent="neutral" icon={CircleCheck} label={tr('Active', 'النشطة')} value={num(k.activeCount)} hint={tr('Available to sell', 'متاحة للبيع')} />
                </>
            )}
            cells={{
                name: (s, reload) => <button type="button" dir="auto" onClick={() => edit(reload, s)} className="max-w-full rounded text-start font-medium text-carbon-900 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{s.name}</button>,
                type: (s) => <><Badge>{own('type', s.type)}</Badge><span dir="auto" className="mt-1 block text-xs text-carbon-500">{detail(s)}</span></>,
                status: (s) => <StateBadge value={s.status} />,
                price: (s) => money(s.price, s.currency),
                employeeId: (s) => (s.employeeName ? <span dir="auto">{s.employeeName}</span> : '—'),
            }}
            menu={(s, reload) => [{ label: tr('Edit', 'تعديل'), act: () => edit(reload, s) }, { label: tr('Add-ons', 'الإضافات'), act: () => additions('service', s) }]}
        />
    );
}
