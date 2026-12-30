'use client';

/** The numbers of a period, shown the same way on the overview, in a report and on its public page. */
import { Clock, Eye, FileText, Heart, Users } from 'lucide-react';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { Badge, Bars, Columns, Option, Row, useWords } from '../kit';
import { CLASS_TONE, CLASSES } from '../shared';

export const NETWORKS: readonly Option[] = [
    ['facebook', ['Facebook', 'فيسبوك']], ['instagram', ['Instagram', 'إنستجرام']], ['threads', ['Threads', 'ثريدز']], ['twitter', ['X', 'إكس']], ['linkedin', ['LinkedIn', 'لينكدإن']], ['linkedin_page', ['LinkedIn page', 'صفحة لينكدإن']],
    ['tiktok', ['TikTok', 'تيك توك']], ['youtube', ['YouTube', 'يوتيوب']], ['pinterest', ['Pinterest', 'بنترست']], ['reddit', ['Reddit', 'ريديت']], ['bluesky', ['Bluesky', 'بلوسكاي']], ['telegram', ['Telegram', 'تيليجرام']], ['discord', ['Discord', 'ديسكورد']],
];
const WEEKDAYS: readonly (readonly [string, string])[] = [['Sunday', 'الأحد'], ['Monday', 'الاثنين'], ['Tuesday', 'الثلاثاء'], ['Wednesday', 'الأربعاء'], ['Thursday', 'الخميس'], ['Friday', 'الجمعة'], ['Saturday', 'السبت']];

export function useChange() {
    const { tr, num } = useWords();
    return (now: number, before: number): string => {
        if (!before) return now ? tr('Nothing in the period before', 'لا يوجد في الفترة السابقة') : tr('Same as before', 'مثل الفترة السابقة');
        const share = Math.round(((now - before) / before) * 100);
        if (!share) return tr('Same as before', 'مثل الفترة السابقة');
        return share > 0 ? tr(`Up ${num(share)}% on the period before`, `أعلى ${num(share)}% من الفترة السابقة`) : tr(`Down ${num(-share)}% on the period before`, `أقل ${num(-share)}% من الفترة السابقة`);
    };
}

export function PeriodNumbers({ data }: { data: Row }) {
    const { tr, say, num, day, label } = useWords();
    const change = useChange();
    const { totals, before } = data;
    const followers = data.followers.reduce((s: number, f: Row) => s + f.now, 0);
    const gained = data.followers.reduce((s: number, f: Row) => s + f.change, 0);
    const signed = (n: number) => (n > 0 ? `+${num(n)}` : num(n));
    const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00–${String((hour + 3) % 24).padStart(2, '0')}:00`;
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard accent="neutral" icon={FileText} label={tr('Posts published', 'المنشورات')} value={num(totals.posts)} hint={change(totals.posts, before.posts)} />
                <KpiCard accent="neutral" icon={Eye} label={tr('Reach', 'الوصول')} value={num(totals.reach)} hint={change(totals.reach, before.reach)} />
                <KpiCard accent="neutral" icon={Heart} label={tr('Engagement', 'التفاعل')} value={num(totals.engagement)} hint={change(totals.engagement, before.engagement)} />
                <KpiCard accent="neutral" icon={Users} label={tr('Followers', 'المتابعون')} value={data.followers.length ? num(followers) : '—'} hint={data.followers.length ? tr(`${signed(gained)} in this period`, `${signed(gained)} في هذه الفترة`) : tr('No connected page gave a number yet', 'لم تُرجع أي صفحة متصلة رقمًا بعد')} />
            </div>
            {totals.posts > totals.measured && (
                <p className="text-pretty text-xs text-carbon-500">{tr(`${num(totals.measured)} of ${num(totals.posts)} posts have numbers from their network. Numbers are read every night, and some networks do not share them.`, `لدى ${num(totals.measured)} من ${num(totals.posts)} منشورات أرقام من شبكاتها. تُقرأ الأرقام كل ليلة، وبعض الشبكات لا تشاركها.`)}</p>
            )}
            <Panel title={tr('Day by day', 'يومًا بيوم')}>
                <Columns title={tr('Engagement by day', 'التفاعل حسب اليوم')} series={[tr('Engagement', 'التفاعل')]} rows={data.days.map((d: Row) => ({ name: day(d.day), values: [d.engagement] }))} format={(n) => num(n)} />
            </Panel>
            {/* Reports made before these numbers were kept do not have them. */}
            {data.classes && (
                <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                    <Panel title={tr('Reach and clicks', 'الوصول والنقرات')} sub={totals.reach ? tr(`${num((totals.clicks / totals.reach) * 100, 2)}% of those reached clicked`, `نقر ${num((totals.clicks / totals.reach) * 100, 2)}% ممن وصل إليهم`) : undefined}>
                        <Columns title={tr('Reach and clicks by day', 'الوصول والنقرات حسب اليوم')} series={[tr('Reach', 'الوصول'), tr('Clicks', 'النقرات')]} rows={data.days.map((d: Row) => ({ name: day(d.day), values: [d.reach ?? 0, d.clicks ?? 0] }))} format={(n) => num(n)} />
                    </Panel>
                    <Panel title={tr('How the posts did', 'أداء المنشورات')} sub={tr('Each post against what its own account usually gets', 'كل منشور مقارنة بالمعتاد في حسابه')}>
                        {Object.values(data.classes as Record<string, number>).some(Boolean)
                            ? <Bars rows={CLASSES.map(([k, text]) => ({ name: say(text), value: data.classes[k] ?? 0, text: num(data.classes[k] ?? 0) }))} empty="" />
                            : <p className="text-body-sm text-carbon-500">{tr('Posts are judged once a week of numbers is known for the account.', 'تُقيَّم المنشورات بعد توفر أرقام أسبوع للحساب.')}</p>}
                    </Panel>
                    <Panel title={tr('Reach by channel', 'الوصول حسب القناة')} className="lg:col-span-2">
                        <Bars rows={data.channels.filter((c: Row) => c.reach > 0).map((c: Row) => ({ name: c.name, value: c.reach, text: `${num(c.reach)} · ${num((c.reach / totals.reach) * 100)}%` }))} empty={tr('No reach was measured in this period.', 'لم يُقَس أي وصول في هذه الفترة.')} />
                    </Panel>
                </div>
            )}
            <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
                <Panel title={tr('Channels', 'القنوات')} sub={tr('By engagement', 'حسب التفاعل')}>
                    {totals.engagement > 0
                        ? <Bars rows={data.channels.map((c: Row) => ({ name: c.name, value: c.engagement, text: tr(`${num(c.engagement)} · ${num(c.posts)} posts`, `${num(c.engagement)} · ${num(c.posts)} منشور`) }))} empty="" />
                        : <Bars rows={data.channels.map((c: Row) => ({ name: c.name, value: c.posts, text: tr(`${num(c.posts)} posts`, `${num(c.posts)} منشور`) }))} empty={tr('Nothing was published in this period.', 'لم يُنشر شيء في هذه الفترة.')} />}
                </Panel>
                <Panel title={tr('Followers', 'المتابعون')}>
                    {data.followers.length ? (
                        <ul className="divide-y divide-carbon-100">{data.followers.map((f: Row) => (
                            <li key={`${f.identifier}-${f.name}`} className="flex items-baseline justify-between gap-3 py-2 text-body-sm">
                                <span className="min-w-0 truncate"><bdi>{f.name}</bdi> <span className="text-carbon-500">{label(NETWORKS, f.identifier)}</span></span>
                                <span className="shrink-0 font-medium tabular-nums">{num(f.now)} <span dir="ltr" className={f.change > 0 ? 'text-success' : 'text-carbon-500'}>{signed(f.change)}</span></span>
                            </li>
                        ))}</ul>
                    ) : <p className="text-body-sm text-carbon-500">{tr('Connect a page in Integrations to follow its audience here.', 'اربط صفحة من التكاملات لمتابعة جمهورها هنا.')}</p>}
                </Panel>
                <Panel title={tr('Best posts', 'أفضل المنشورات')}>
                    {data.top.length ? <ol className="space-y-4">{data.top.map((p: Row) => (
                        <li key={p.id} className="text-body-sm">
                            <p dir="auto" className="line-clamp-2 text-carbon-900">{p.content || tr('Post without text', 'منشور بلا نص')}</p>
                            <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-carbon-500"><bdi>{p.channel}</bdi><span>{day(p.published_at)}</span><span className="font-medium text-carbon-800">{tr(`${num(p.engagement)} engagement`, `${num(p.engagement)} تفاعل`)}</span>{p.classification && <Badge tone={CLASS_TONE[p.classification]}>{label(CLASSES, p.classification)}{p.score != null && ` ${num(p.score, 2)}`}</Badge>}{p.url && <a href={p.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{tr('Open', 'فتح')}</a>}</p>
                        </li>
                    ))}</ol> : <p className="text-body-sm text-carbon-500">{tr('Posts with engagement show up here.', 'تظهر هنا المنشورات التي حصلت على تفاعل.')}</p>}
                </Panel>
                <Panel title={tr('Best times', 'أفضل الأوقات')} sub={data.timezone}>
                    {data.best_times.length ? <ul className="space-y-3">{data.best_times.map((b: Row) => (
                        <li key={`${b.weekday}-${b.hour}`} className="flex items-center gap-3 text-body-sm">
                            <Clock size={16} className="shrink-0 text-carbon-400" />
                            <span className="min-w-0 flex-1">{say(WEEKDAYS[b.weekday])} <bdi className="tabular-nums">{clock(b.hour)}</bdi></span>
                            <span className="shrink-0 text-xs text-carbon-500">{tr(`${num(b.average, 1)} on average, ${num(b.posts)} posts`, `${num(b.average, 1)} في المتوسط، ${num(b.posts)} منشور`)}</span>
                        </li>
                    ))}</ul> : <p className="text-body-sm text-carbon-500">{tr('At least five posts with numbers are needed to compare times.', 'نحتاج إلى خمسة منشورات على الأقل لها أرقام للمقارنة بين الأوقات.')}</p>}
                </Panel>
            </div>
        </div>
    );
}
