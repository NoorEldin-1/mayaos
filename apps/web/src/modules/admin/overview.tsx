'use client';

import { Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Details, Stage, usePicked } from '@components/Scene';
import { type Group, GroupTree } from '@/scenes/groups';
import { LICENSE_STATUS } from '../billing';
import { Badge, Empty, Loading, Option, Row, useApi, useWords } from '../kit';
import { ACTIONS, ENTITIES } from './labels';
import { TIERS, useCreateTenant, useUsd } from './tenants';

const PARTS: readonly Option[] = [['site', ['The website', 'الموقع']], ['api', ['The API', 'واجهة البرمجة']], ['database', ['The database', 'قاعدة البيانات']], ['queue', ['The queue', 'قائمة المهام']], ['background', ['Background work', 'العمل في الخلفية']]];

/** The workspaces in the middle; what is out of order, what waits and who is new around them. */
function PlatformScene({ groups, count, children }: { groups: Group[]; count: string; children: ReactNode }) {
    const { tr } = useWords();
    const [item, pick] = usePicked(groups.flatMap((g) => g.items));
    return (
        <Stage
            id="admin" label={tr('the platform today', 'المنصة اليوم')} list={children} empty={item ? undefined : <></>}
            scene={<GroupTree groups={groups} core={{ value: count, label: tr('in all', 'في المجموع') }} picked={item?.id} onPick={pick} none={tr('Nothing here.', 'لا شيء هنا.')} />}
            panel={<Details item={item} eyebrow={tr('Platform', 'المنصة')} />}
        />
    );
}

/** What needs somebody today, then how the platform is doing. */
export default function Overview({ go }: { go: (room: string, id?: string) => void }) {
    const { tr, num, day, moment, label, say } = useWords();
    const usd = useUsd();
    const create = useCreateTenant((r) => go('tenants', r.id));
    const { data, error, reload } = useApi<Row>('/api/admin/overview');
    if (!data) return <Loading error={error} reload={reload} />;
    const { stats: s } = data;
    const line = (key: string, id: string | null, children: ReactNode) => <li key={key}>{id ? <button type="button" onClick={() => go('tenants', id)} className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-start text-body-sm hover:bg-carbon-50">{children}</button> : <div className="py-2.5 text-body-sm">{children}</div>}</li>;
    const open = (c: Row) => () => go('tenants', c.id);
    const groups: Group[] = [
        { id: 'problems', title: tr('Out of order', 'أعطال'), items: data.problems.map((p: string) => ({ id: `p-${p}`, title: label(PARTS, p), status: tr('Does not answer', 'لا يستجيب'), tone: 'bad' as const })) },
        { id: 'alerts', title: tr('To decide', 'بانتظار قرار'), items: data.alerts.map((a: Row) => ({ id: `a-${a.id}`, title: a.name, status: tr('Look at its cost', 'راجع تكلفتها'), tone: 'warn' as const, onOpen: open(a), open: tr('Open the workspace', 'فتح المساحة') })) },
        { id: 'newest', title: tr('New here', 'الجديدة'), items: data.newest.map((c: Row) => ({ id: `n-${c.id}`, title: c.name, tone: 'neutral' as const, when: c.created_at ? day(c.created_at) : undefined, onOpen: open(c), open: tr('Open the workspace', 'فتح المساحة') })) },
    ];
    return (
        <PlatformScene groups={groups} count={num(s.workspaces)}><div className="space-y-5">
            {data.problems.length > 0 && <p role="alert" className="rounded-xl bg-error-bg px-4 py-3 text-body-sm">{tr('Something is not working:', 'هناك ما لا يعمل:')} {data.problems.map((p: string) => label(PARTS, p)).join(tr(', ', '، '))}</p>}
            <div className="flex justify-end"><Button onClick={create}><Plus size={16} />{tr('New workspace', 'مساحة عمل جديدة')}</Button></div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard accent="neutral" label={tr('Workspaces', 'مساحات العمل')} value={num(s.workspaces)} hint={tr(`${num(s.new_this_month)} new this month`, `${num(s.new_this_month)} جديدة هذا الشهر`)} />
                <KpiCard accent="neutral" label={tr('Paid each month', 'الإيراد الشهري')} value={<span dir="ltr" className="text-2xl">{usd(s.mrr)}</span>} hint={tr(`${usd(s.arr)} a year`, `${usd(s.arr)} سنويًا`)} />
                <KpiCard accent="neutral" label={tr('Paying workspaces', 'مساحات تدفع')} value={num(s.active)} hint={tr(`${num(s.trialing)} on trial`, `${num(s.trialing)} في فترة تجربة`)} />
                <KpiCard accent="neutral" label={tr('AI cost so far', 'تكلفة الذكاء الاصطناعي حتى الآن')} value={<span dir="ltr" className="text-2xl">{usd(s.ai_cost)}</span>} hint={tr(`${num(s.users)} people`, `${num(s.users)} شخص`)} />
            </div>
            <Panel title={tr('Needs a decision', 'تحتاج إلى قرار')}>
                {data.alerts.length ? <ul className="divide-y divide-carbon-100">{data.alerts.map((a: Row) => line(a.id, a.id, <><span className="flex min-w-0 items-center gap-2"><bdi className="truncate font-medium">{a.name}</bdi><Badge tone={a.kind === 'unprofitable' ? 'bad' : 'warn'}>{a.kind === 'unprofitable' ? tr('Costs more than it pays', 'تكلف أكثر مما تدفع') : tr('AI allowance used up', 'استهلكت حصة الذكاء الاصطناعي')}</Badge></span><span className="text-xs tabular-nums text-carbon-600">{tr('Pays', 'تدفع')} {usd(a.mrr)} · {tr('costs', 'تكلف')} {usd(a.cost)}</span></>))}</ul>
                    : <p className="text-body-sm text-carbon-500">{tr('No workspace costs more than it pays, and none ran out of AI.', 'لا توجد مساحة تكلف أكثر مما تدفع، ولا مساحة نفدت حصتها.')}</p>}
            </Panel>
            <div className="grid items-start gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                <Panel title={tr('Newest workspaces', 'أحدث المساحات')}>
                    {data.newest.length ? <ul className="divide-y divide-carbon-100">{data.newest.map((c: Row) => line(c.id, c.id, <><span className="flex min-w-0 items-center gap-2"><bdi className="truncate font-medium">{c.name}</bdi><Badge tone={LICENSE_STATUS[c.status]?.[0]}>{say(LICENSE_STATUS[c.status]?.[1] ?? [c.status, c.status])}</Badge></span><span className="text-xs text-carbon-600">{label(TIERS, c.subscription_tier)} · {day(c.created_at)}</span></>))}</ul> : <Empty text={tr('No workspace yet.', 'لا توجد مساحة عمل بعد.')} />}
                </Panel>
                <Panel title={tr('Last changes by platform admins', 'آخر ما فعله مديرو المنصة')} action={<Button size="sm" variant="ghost" onClick={() => go('log')}>{tr('All', 'الكل')}</Button>}>
                    {data.recent.length ? <ul className="divide-y divide-carbon-100">{data.recent.map((r: Row) => line(r.id, null, <><p><b className="font-semibold">{label(ACTIONS, r.action)}</b> <span className="text-carbon-500">{label(ENTITIES, r.entity)}</span> {r.label && <bdi className="break-words">{r.label}</bdi>}</p><p className="text-xs text-carbon-500"><bdi>{r.user_email ?? '—'}</bdi> · {moment(r.created_at)}</p></>))}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing yet.', 'لا شيء بعد.')}</p>}
                </Panel>
            </div>
        </div></PlatformScene>
    );
}
