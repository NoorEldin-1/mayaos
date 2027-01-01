'use client';

import { Select } from '@components/Controls';
import { ArrowUpRight, CalendarClock, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Badge, inputClass, Loading, Option, Row, useApi, useWords } from '../kit';
import { PeriodNumbers } from './numbers';
import { WeekScene } from '@/scenes/marketing';

export const PERIODS: readonly Option[] = [['7', ['Last 7 days', 'آخر 7 أيام']], ['30', ['Last 30 days', 'آخر 30 يومًا']], ['90', ['Last 90 days', 'آخر 90 يومًا']]];

const PIPELINE: readonly Option[] = [['DRAFT', ['Drafts', 'مسودات']], ['QUEUE', ['Scheduled', 'مجدولة']], ['PUBLISHED', ['Published', 'منشورة']], ['ERROR', ['Did not go out', 'لم تُنشر']]];
const HAPPENED: readonly Option[] = [['post_draft', ['Draft', 'مسودة']], ['post_queue', ['Scheduled', 'مجدول']], ['post_published', ['Published', 'نُشر']], ['post_error', ['Did not go out', 'لم يُنشر']], ['ads', ['Ad campaign', 'حملة إعلانية']], ['email', ['Email sent', 'رسالة أُرسلت']]];

/** What is being made, what the ads bring and what happened last. */
function Board({ data }: { data: Row }) {
    const { tr, say, num, money, label, moment } = useWords();
    return (
        <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
            <Panel title={tr('Posts by state', 'المنشورات حسب الحالة')} className="lg:col-span-2">
                <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-carbon-200 bg-carbon-200 sm:grid-cols-4">{PIPELINE.map(([state, text]) => (
                    <li key={state}><Link href={`/marketing#content?state=${state}`} className="block bg-card p-4 hover:bg-carbon-50"><span className="block text-xl font-semibold tabular-nums">{num(data.pipeline[state])}</span><span className="text-xs text-carbon-600">{say(text)}</span></Link></li>
                ))}</ul>
            </Panel>
            <Panel title={tr('Ads that reach the most', 'الإعلانات الأكثر وصولًا')} sub={tr(`${num(data.ads_running)} campaigns run now`, `${num(data.ads_running)} حملات تعمل الآن`)}>
                {data.ads.length ? <ul className="divide-y divide-carbon-100">{data.ads.map((c: Row) => (
                    <li key={c.id} className="py-2.5 text-body-sm first:pt-0 last:pb-0"><p dir="auto" className="truncate font-medium text-carbon-900">{c.name}</p><p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-carbon-600"><span>{tr(`${num(c.reach)} reached`, `وصول ${num(c.reach)}`)}</span><span>{tr(`${num(c.ctr, 2)}% clicked`, `نقر ${num(c.ctr, 2)}%`)}</span><span>{c.currency ? money(c.spend, c.currency) : num(c.spend, 2)}</span></p></li>
                ))}</ul> : <p className="text-body-sm text-carbon-500">{tr('Ad campaigns with results show up here.', 'تظهر هنا الحملات الإعلانية التي حققت نتائج.')}</p>}
            </Panel>
            <Panel title={tr('What happened last', 'آخر ما حدث')}>
                {data.activity.length ? <ul tabIndex={0} aria-label={tr('What happened last', 'آخر ما حدث')} className="scrollbar-custom max-h-72 space-y-3 overflow-y-auto">{data.activity.map((a: Row) => (
                    <li key={`${a.kind}-${a.id}`} className="text-body-sm"><Link href={a.url} className="block min-w-0 hover:underline"><span dir="auto" className="block truncate text-carbon-900">{a.name || tr('Post without text', 'منشور بلا نص')}</span></Link><p className="mt-0.5 flex items-center gap-2 text-xs text-carbon-500"><Badge tone={a.kind === 'post_error' ? 'bad' : a.kind === 'post_published' || a.kind === 'email' ? 'good' : 'neutral'}>{label(HAPPENED, a.kind)}</Badge>{moment(a.at)}</p></li>
                ))}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing yet.', 'لا شيء بعد.')}</p>}
            </Panel>
        </div>
    );
}

export default function Overview() {
    const { tr, say, num, moment } = useWords();
    const [days, setDays] = useState('30');
    const { data, error, reload } = useApi<Row>(`/api/marketing/overview?days=${days}`);
    const words: Record<string, (n: number) => string> = {
        failed: (n) => tr(`${num(n)} ${n === 1 ? 'post' : 'posts'} failed to publish this month`, `منشورات فشل نشرها هذا الشهر: ${num(n)}`),
        disabled: (n) => tr(`${num(n)} accounts need to be connected again`, `${num(n)} حسابات تحتاج إلى إعادة الربط`),
        handovers: (n) => tr(`${num(n)} conversations wait for a person`, `${num(n)} محادثات تنتظر موظفًا`),
        ending: (n) => tr(`${num(n)} campaigns end within three days`, `${num(n)} حملات تنتهي خلال ثلاثة أيام`),
        drafts: (n) => tr(`${num(n)} drafts are older than a week`, `${num(n)} مسودات أقدم من أسبوع`),
        quiet: () => tr('Nothing is scheduled for the next seven days', 'لا يوجد شيء مجدول خلال الأيام السبعة القادمة'),
        no_channels: () => tr('No channel is connected yet', 'لا توجد قناة متصلة بعد'),
    };
    return (
        <div className="space-y-5">
            <Select aria-label={tr('Period', 'الفترة')} value={days} onChange={(e) => setDays(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}>
                {PERIODS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
            </Select>
            {!data ? <Loading error={error} reload={reload} /> : (
                <WeekScene>
                    <div className="space-y-5">
                    <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                        <Panel title={tr('Needs you', 'يحتاج إلى تدخلك')}>
                            {data.attention.length ? <ul className="space-y-1">{data.attention.map((a: Row) => (
                                <li key={a.key}>
                                    <Link href={a.url} className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-body-sm text-carbon-800 hover:bg-carbon-50">
                                        {words[a.key](a.count)}<ArrowUpRight size={16} className="shrink-0 text-carbon-400 rtl:-scale-x-100" />
                                    </Link>
                                </li>
                            ))}</ul> : <p className="flex items-center gap-2 text-body-sm text-carbon-600"><CheckCircle2 size={18} className="shrink-0 text-success" />{tr('Everything is in order.', 'كل شيء على ما يرام.')}</p>}
                        </Panel>
                        <Panel title={tr('Next posts', 'المنشورات القادمة')} sub={tr(`${num(data.queued)} in the next seven days`, `${num(data.queued)} خلال الأيام السبعة القادمة`)}>
                            {data.next.length ? <ul className="space-y-3">{data.next.map((p: Row) => (
                                <li key={p.id} className="flex gap-3 text-body-sm">
                                    <CalendarClock size={16} className="mt-0.5 shrink-0 text-carbon-400" />
                                    <div className="min-w-0"><p dir="auto" className="truncate text-carbon-900">{p.content || tr('Post without text', 'منشور بلا نص')}</p><p className="text-xs text-carbon-500">{moment(p.published_at)} · <bdi>{p.integration?.name}</bdi></p></div>
                                </li>
                            ))}</ul> : <p className="text-body-sm text-carbon-500">{tr('Schedule posts in Compose and they show up here.', 'جدول منشورات من تبويب الإنشاء لتظهر هنا.')}</p>}
                        </Panel>
                    </div>
                    <Board data={data} />
                    <PeriodNumbers data={data} />
                    </div>
                </WeekScene>
            )}
        </div>
    );
}
