'use client';

/** The workspace as one tree: what waits in the middle, the sections around it, and the work of the one that is picked. */
import axios from 'axios';
import { AlarmClock, Briefcase, Check, Clock, DollarSign, Gavel, Headset, Megaphone, MessageSquare, Mic, Package, ShieldCheck, Users, Warehouse, Workflow, X, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { channelName } from '@components/Inbox/parts';
import { Card, Details, Item, Stage, Strip, Tree, usePicked, type Branch } from '@components/Scene';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { Loading, post, Row, useApi, useIsManager, useRun, useWords, Words } from '@/modules/kit';
import { ATTENTION } from '@/modules/pulse';
import { Kind, useItems } from './rows';

interface Place { name: Words; icon: LucideIcon; unit: Words; money?: boolean; url: string; rows: (data: Row) => Row[]; kind: Kind; /** Where its waiting work points to. */ at?: string[] }
const list = (d: Row) => d.data as Row[];
const PLACES: Record<string, Place> = {
    sales: { name: ['Sales', 'المبيعات'], icon: Briefcase, unit: ['active deals', 'صفقات نشطة'], url: '/api/records/deals', rows: (d) => list(d).filter((r) => r.stage !== 'won' && r.stage !== 'lost'), kind: 'deals' },
    support: { name: ['Support', 'الدعم'], icon: Headset, unit: ['open tickets', 'تذاكر مفتوحة'], url: '/api/records/tickets', rows: (d) => list(d).filter((r) => !['solved', 'ai_solved', 'closed'].includes(r.status)), kind: 'tickets' },
    finance: { name: ['Finance', 'المالية'], icon: DollarSign, unit: ['to collect', 'مستحقات'], money: true, url: '/api/records/invoices?status=sent', rows: list, kind: 'invoices' },
    'operations-hub': { name: ['Inbox', 'صندوق الوارد'], icon: MessageSquare, unit: ['open conversations', 'محادثات مفتوحة'], url: '/api/inbox/conversations', rows: (d) => d.conversations, kind: 'conversations', at: ['/inbox', '/operations-hub'] },
    time: { name: ['Time', 'الوقت'], icon: Clock, unit: ['open tasks', 'مهام مفتوحة'], url: '/api/records/tasks', rows: (d) => list(d).filter((r) => r.status === 'todo' || r.status === 'doing'), kind: 'tasks' },
    marketing: { name: ['Marketing', 'التسويق'], icon: Megaphone, unit: ['scheduled posts', 'منشورات مجدولة'], url: '/api/marketing/overview', rows: (d) => d.next, kind: 'posts', at: ['/calendar', '/marketing', '/integrations'] },
    'call-center': { name: ['Calls', 'المكالمات'], icon: Mic, unit: ['calls today', 'مكالمات اليوم'], url: '/api/records/calls', rows: list, kind: 'calls' },
    hr: { name: ['People', 'الموظفون'], icon: Users, unit: ['employees', 'موظفون'], url: '/api/records/employees', rows: list, kind: 'employees' },
    reputation: { name: ['Reputation', 'السمعة'], icon: ShieldCheck, unit: ['mentions this week', 'إشارات هذا الأسبوع'], url: '/api/records/reviews', rows: list, kind: 'reviews', at: ['/reputation-intelligence'] },
    products: { name: ['Products', 'المنتجات'], icon: Package, unit: ['in the catalogue', 'في الكتالوج'], url: '/api/records/products', rows: list, kind: 'products' },
    legal: { name: ['Legal', 'القانوني'], icon: Gavel, unit: ['active contracts', 'عقود سارية'], url: '/api/records/documents', rows: list, kind: 'documents', at: ['/legal-advisor'] },
    automations: { name: ['Automations', 'الأتمتة'], icon: Workflow, unit: ['turned on', 'مفعّلة'], url: '/api/automations', rows: (d) => d.automations, kind: 'automations', at: ['/smart-automations'] },
    warehouse: { name: ['Warehouse', 'المخزن'], icon: Warehouse, unit: ['places', 'أماكن'], url: '/api/records/warehouses', rows: list, kind: 'warehouses' },
};
const WAITS = 'waits';
const MOST = 8;
const byWeight = { bad: 0, warn: 1, info: 2, neutral: 3, good: 4 };

export function HomeScene({ below }: { below?: React.ReactNode }) {
    const { tr, say, num, money, lang } = useWords();
    const manager = useIsManager();
    const { busy, run } = useRun();
    const { data, error, reload } = useApi<Row>('/api/command-center');
    const [branch, setBranch] = useState<string | null>(null);
    const [kept, setKept] = useState<Record<string, Row[]>>({});
    const of = useItems(data?.currency);

    const waitsAt = (key: string, href: string): Row[] => (data?.attention ?? []).filter((a: Row) => (PLACES[key].at ?? [href.split('#')[0]]).includes(a.href.split('#')[0]));
    const modules = ((data?.modules ?? []) as Row[]).filter((m) => PLACES[m.key]).map((m) => ({ ...m, waits: waitsAt(m.key, m.href).reduce((s, a) => s + a.count, 0) }) as Row)
        .sort((a, b) => Number(b.waits > 0) - Number(a.waits > 0) || Number(Boolean(b.value)) - Number(Boolean(a.value))).slice(0, MOST - 1);
    const total = ((data?.attention ?? []) as Row[]).reduce((s, a) => s + a.count, 0) + (data?.waiting ?? 0);
    const active = branch ?? (total > 0 || !modules.length ? WAITS : modules[0].key);
    const place = PLACES[active];

    useEffect(() => {
        if (!data || !place || kept[active]) return;
        let live = true;
        const keep = (rows: Row[]) => live && setKept((k) => ({ ...k, [active]: rows }));
        // A section this person may not read has nothing to show here.
        axios.get<Row>(place.url).then((r) => keep(place.rows(r.data) ?? []), () => keep([]));
        return () => { live = false; };
    }, [data, active]); // eslint-disable-line react-hooks/exhaustive-deps

    const href = modules.find((m) => m.key === active)?.href as string | undefined;
    const leaves: Item[] | null = !data ? null : active === WAITS
        ? [
            ...data.intakes.map((i: Row): Item => ({ id: i.id, title: i.title ?? tr('A message that needs a look', 'رسالة تحتاج مراجعة'), status: tr('Waits for your yes', 'بانتظار موافقتك'), tone: 'warn', owner: i.channel ? channelName(i.channel, lang) : undefined, href: '/operations-hub#approvals', open: tr('All suggestions', 'كل الاقتراحات'), facts: [[tr('Sure', 'الثقة'), `${num(i.confidence * 100)}%`], [tr('Sensitive', 'الحساسية'), `${num(i.criticality * 100)}%`]] })),
            ...data.attention.map((a: Row): Item => ({ id: a.key, title: ATTENTION[a.key] ? say(ATTENTION[a.key]) : a.key, value: num(a.count), status: a.level === 'high' ? tr('Urgent', 'عاجل') : tr('Waiting', 'ينتظر'), tone: a.level === 'high' ? 'bad' : 'warn', href: a.href, open: tr('Go to it', 'الانتقال إليه') })),
        ]
        : kept[active]?.map((r) => ({ ...of[place.kind](r), href, open: tr('Open the section', 'فتح القسم') })).sort((a, b) => byWeight[a.tone ?? 'neutral'] - byWeight[b.tone ?? 'neutral']) ?? null;
    const [item, pick] = usePicked(leaves ?? []);
    if (!data) return <Loading error={error} reload={reload} />;

    const branches: Branch[] = [
        { id: WAITS, title: tr('Needs you', 'يحتاجك الآن'), icon: AlarmClock, value: num(total), note: total ? tr('from every section', 'من كل الأقسام') : tr('all clear', 'لا شيء معلّق'), tone: total ? 'warn' : 'good' },
        ...modules.map((m): Branch => ({
            id: m.key, title: say(PLACES[m.key].name), icon: PLACES[m.key].icon, value: m.value === null ? undefined : PLACES[m.key].money ? money(m.value, data.currency) : num(m.value),
            note: m.waits ? tr(`${num(m.waits)} waiting`, `${num(m.waits)} بالانتظار`) : say(PLACES[m.key].unit), tone: m.waits ? 'warn' : 'neutral',
        })),
    ];
    const intake = data.intakes.find((i: Row) => i.id === item?.id) as Row | undefined;
    const decide = (decision: 'approve' | 'reject') => void run(decision, () => post('/api/app/operations-hub/run', { action: 'decide', input: { intake_id: intake!.id, decision, decision_token: `${intake!.id}:${decision}` } }), decision === 'approve' ? tr('Approved.', 'تمت الموافقة.') : tr('Rejected. Nothing was done.', 'تم الرفض ولم يُنفذ شيء.')).then(reload);
    const { facts } = data;
    return (
        <Stage
            id="home" label={tr('Your workspace', 'مساحة عملك')}
            kpis={(
                <Strip items={[
                    ...(facts.revenue !== null ? [{ label: tr('Revenue collected', 'الإيراد المحصّل'), value: money(facts.revenue, data.currency) }] : []),
                    ...(facts.owed !== null ? [{ label: tr('To collect', 'مستحقات للتحصيل'), value: money(facts.owed, data.currency), note: facts.late ? tr(`${num(facts.late)} late`, `${num(facts.late)} متأخرة`) : undefined, tone: 'bad' as const }] : []),
                    ...data.kpis.filter((k: Row) => k.key !== 'revenue').map((k: Row) => ({ label: k.key === 'pipeline' ? tr('Open deals, value', 'قيمة الصفقات المفتوحة') : k.key === 'deals' ? tr('Active deals', 'صفقات نشطة') : tr('Open tasks', 'مهام مفتوحة'), value: k.key === 'pipeline' ? money(k.value, data.currency) : num(k.value), note: k.change === null ? undefined : <bdi dir="ltr" title={tr('The last five days beside the five before them', 'آخر خمسة أيام مقارنة بالخمسة التي قبلها')}>{k.change > 0 ? '+' : ''}{num(k.change)}%</bdi> })),
                ]} />
            )}
            scene={(
                <Tree
                    core={{ value: num(total), label: total ? tr('things need you', 'أشياء تحتاجك') : tr('all clear today', 'لا شيء معلّق اليوم'), lit: 3 }}
                    branches={branches} active={active} onBranch={setBranch} leaves={leaves} picked={item?.id} onLeaf={pick}
                    none={active === WAITS ? tr('Nothing is waiting for you.', 'لا يوجد ما ينتظرك.') : tr('Nothing here yet.', 'لا يوجد شيء هنا بعد.')}
                />
            )}
            panel={(
                <Details item={item} eyebrow={active === WAITS ? tr('Needs you', 'يحتاجك الآن') : say(place.name)}>
                    {intake && manager && (
                        <div className="flex gap-2">
                            <Button size="sm" loading={busy === 'approve'} disabled={busy !== null} onClick={() => decide('approve')}><Check size={14} />{tr('Approve', 'موافقة')}</Button>
                            <Button size="sm" variant="secondary" loading={busy === 'reject'} disabled={busy !== null} onClick={() => decide('reject')}><X size={14} />{tr('Reject', 'رفض')}</Button>
                        </div>
                    )}
                    {!item && <p className="text-body-sm text-carbon-600">{tr('Pick a section to see its work.', 'اختر قسمًا لترى ما فيه.')}</p>}
                    {!item && href && <Link href={href} className="text-body-sm font-semibold text-carbon-900 underline underline-offset-4">{tr('Open the section', 'فتح القسم')}</Link>}
                    {data.activity.length > 0 && (
                        <Card title={tr('What happened last', 'آخر ما حدث')}>
                            <ul className="space-y-2 text-xs text-carbon-600">{data.activity.slice(0, 4).map((a: Row) => <li key={a.id} dir="auto" className="line-clamp-2">{[a.user_name, a.label].filter(Boolean).join(': ')}</li>)}</ul>
                        </Card>
                    )}
                </Details>
            )}
            list={below}
        />
    );
}
