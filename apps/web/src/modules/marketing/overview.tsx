'use client';

import { ArrowUpRight, CalendarClock, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { inputClass, Loading, Option, Row, useApi, useWords } from '../kit';
import { PeriodNumbers } from './numbers';

export const PERIODS: readonly Option[] = [['7', ['Last 7 days', 'آخر 7 أيام']], ['30', ['Last 30 days', 'آخر 30 يومًا']], ['90', ['Last 90 days', 'آخر 90 يومًا']]];

export default function Overview() {
    const { tr, say, num, moment } = useWords();
    const [days, setDays] = useState('30');
    const { data, error, reload } = useApi<Row>(`/api/marketing/overview?days=${days}`);
    const words: Record<string, (n: number) => string> = {
        failed: (n) => tr(`${num(n)} posts failed to publish this month`, `${num(n)} منشورات فشل نشرها هذا الشهر`),
        disabled: (n) => tr(`${num(n)} accounts need to be connected again`, `${num(n)} حسابات تحتاج إلى إعادة الربط`),
        handovers: (n) => tr(`${num(n)} conversations wait for a person`, `${num(n)} محادثات تنتظر موظفًا`),
        ending: (n) => tr(`${num(n)} campaigns end within three days`, `${num(n)} حملات تنتهي خلال ثلاثة أيام`),
        drafts: (n) => tr(`${num(n)} drafts are older than a week`, `${num(n)} مسودات أقدم من أسبوع`),
        quiet: () => tr('Nothing is scheduled for the next seven days', 'لا يوجد شيء مجدول خلال الأيام السبعة القادمة'),
        no_channels: () => tr('No channel is connected yet', 'لا توجد قناة متصلة بعد'),
    };
    return (
        <div className="space-y-5">
            <select aria-label={tr('Period', 'الفترة')} value={days} onChange={(e) => setDays(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}>
                {PERIODS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}
            </select>
            {!data ? <Loading error={error} reload={reload} /> : (
                <>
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
                    <PeriodNumbers data={data} />
                </>
            )}
        </div>
    );
}
