'use client';

import { Select } from '@components/Controls';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import AnalyticsPanel from '@components/Analytics/AnalyticsPanel';
import Button from '@components/UI/Button';
import { Link } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Empty, inputClass, Loading, Option, Row, useApi, useRun, useWords } from '../kit';
import { marketing } from './compose';
import { PeriodNumbers } from './numbers';
import { ReachScene } from '@/scenes/marketing';

const WINDOWS: readonly Option[] = [['7', ['Last 7 days', 'آخر 7 أيام']], ['14', ['Last 14 days', 'آخر 14 يومًا']], ['30', ['Last 30 days', 'آخر 30 يومًا']], ['90', ['Last 90 days', 'آخر 90 يومًا']]];
/** The networks that give the numbers of a post. */
const READ: Record<string, string> = { facebook: 'facebook', instagram: 'instagram', twitter: 'x', linkedin: 'linkedin', tiktok: 'tiktok' };

export default function Analytics() {
    const { tr, say, num } = useWords();
    const { busy, run, notice } = useRun();
    const [days, setDays] = useState('30');
    const { data, error, reload } = useApi<Row>(`/api/marketing/overview?days=${days}`);
    const cards = useApi<Row[]>('/api/integrations?organic=1').data;
    const nets = [...new Set((cards ?? []).filter((c) => !c.disabled && READ[c.identifier]).map((c) => READ[c.identifier]))];
    const sync = () => void run('sync', async () => {
        let read = 0;
        const failed: string[] = [];
        // One after the other: every network counts how often it is asked.
        for (const platform of nets) {
            const r = await marketing('get_stats', { scope: 'posts', platform, live: true });
            read += r.synced ?? 0;
            if (r.sync_error) failed.push(platform);
        }
        return { read, failed };
    }).then((r) => {
        if (!r) return;
        notice(r.read ? tr(`Read the numbers of ${num(r.read)} posts.`, `قُرئت أرقام ${num(r.read)} منشورات.`) : tr('The networks gave no new numbers.', 'لم ترسل الشبكات أرقامًا جديدة.'), !r.failed.length);
        reload();
    });
    return (
        <div className="space-y-5">
            <AnalyticsPanel />
            <div className="flex flex-wrap items-center gap-2">
                <Select aria-label={tr('Period', 'الفترة')} value={days} onChange={(e) => setDays(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}>{WINDOWS.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>
                {nets.length > 0 && <Button variant="secondary" className="ms-auto" loading={busy === 'sync'} onClick={sync}><RefreshCw size={16} />{tr('Read the numbers now', 'قراءة الأرقام الآن')}</Button>}
            </div>
            {cards && !nets.length && <Empty text={tr('Connect your pages in Integrations and their numbers show up here.', 'اربط صفحاتك من التكاملات لتظهر أرقامها هنا.')} action={<Link href="/integrations" className="text-body-sm font-semibold underline">{tr('Integrations', 'التكاملات')}</Link>} />}
            {data ? <ReachScene data={data}><PeriodNumbers data={data} /></ReachScene> : <Loading error={error} reload={reload} />}
        </div>
    );
}
