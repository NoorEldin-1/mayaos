'use client';

/** What is about to be published, and where the attention came from. */
import { ReactNode, useMemo } from 'react';
import { Details, Flow, Ribbon, type Span, Stage, type Stream, usePicked } from '@components/Scene';
import { Loading, Row, useApi, useWords } from '@/modules/kit';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const pictureOf = (post: { image?: { url: string; is_video?: boolean }[] | null }): string | null => { const first = post.image?.[0]; return first && !first.is_video && !/\.(mp4|mov|webm)$/i.test(first.url) ? first.url : null; };

/** The next seven days: a row for each channel, and its posts at their hour. */
export function WeekScene({ children }: { children: ReactNode }) {
    const { tr, moment, num, lang } = useWords();
    const [from, to] = useMemo(() => { const start = new Date(); start.setMinutes(0, 0, 0); return [start.getTime(), start.getTime() + 7 * DAY]; }, []);
    const { data, error, reload } = useApi<Row[]>(`/api/posts?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`);
    const posts: Row[] = (Array.isArray(data) ? data : []).filter((p) => p.published_at && p.state !== 'DRAFT');
    const spans: (Span & { channel: string })[] = posts.map((p) => ({
        id: p.id, title: p.content || tr('Post without text', 'منشور بلا نص'), from: Date.parse(p.published_at), image: pictureOf(p as never), when: moment(p.published_at), channel: p.integration?.name ?? tr('No channel', 'بلا قناة'), owner: p.integration?.name,
        status: p.state === 'QUEUE' ? tr('Scheduled', 'مجدول') : p.state === 'PUBLISHED' ? tr('Published', 'نُشر') : tr('Did not go out', 'لم يُنشر'), tone: p.state === 'QUEUE' ? 'info' : p.state === 'PUBLISHED' ? 'good' : 'bad', href: `/posts/${p.id}`, open: tr('Open the post', 'فتح المنشور'),
    }));
    const [item, pick] = usePicked(spans);
    const names = [...new Set(spans.map((s) => s.channel))];
    const date = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric' });
    const midnight = new Date(from);
    midnight.setHours(24, 0, 0, 0);
    const marks = Array.from({ length: 7 }, (_, i) => midnight.getTime() + i * DAY).filter((at) => at < to).map((at) => ({ at, text: date.format(at) }));
    return (
        <Stage
            id="marketing" label={tr('the posts of the next seven days', 'منشورات الأيام السبعة القادمة')} list={children}
            scene={!data ? <Loading error={error} reload={reload} /> : (
                <Ribbon
                    from={from} to={to} marks={marks} now={Date.now()} picked={item?.id} onPick={pick} none={tr('Nothing is scheduled in these seven days.', 'لا شيء مجدول في هذه الأيام السبعة.')}
                    rows={names.length ? names.slice(0, 8).map((name) => { const mine = spans.filter((s) => s.channel === name); return { id: name, title: name, note: tr(`${num(mine.length)} posts`, `${num(mine.length)} منشور`), items: mine }; }) : [{ id: 'none', title: tr('Channels', 'القنوات'), items: [] }]}
                />
            )}
            panel={item ? <Details item={{ ...item, title: item.title.length > 90 ? `${item.title.slice(0, 90)}…` : item.title, note: item.title.length > 90 ? item.title : undefined }} eyebrow={tr('Next to go out', 'التالي في النشر')} /> : <p className="text-body-sm text-carbon-500">{tr('Schedule a post and it appears here with its picture and its hour.', 'جدول منشورًا ليظهر هنا بصورته وساعته.')}</p>}
        />
    );
}

/** The channels on one side, the posts that were answered most on the other. */
export function ReachScene({ data, children }: { data: Row; children?: ReactNode }) {
    const { tr, num, day } = useWords();
    const { totals } = data;
    const into: Stream[] = data.channels.map((c: Row, i: number) => ({
        id: `c${i}`, title: c.name, value: num(c.engagement), amount: c.engagement, status: tr(`${num(c.posts)} posts`, `${num(c.posts)} منشور`), tone: 'neutral', facts: [[tr('Reach', 'الوصول'), num(c.reach)], [tr('Share of engagement', 'نصيبها من التفاعل'), totals.engagement ? `${num((c.engagement / totals.engagement) * 100)}%` : null]],
    }));
    const out: Stream[] = data.top.map((p: Row) => ({ id: p.id, title: p.content || tr('Post without text', 'منشور بلا نص'), value: num(p.engagement), amount: p.engagement, owner: p.channel, when: day(p.published_at), href: `/posts/${p.id}`, open: tr('Open the post', 'فتح المنشور') }));
    const [item, pick] = usePicked<Stream>([...into, ...out]);
    return (
        <Stage
            id="analytics" label={tr('where the engagement came from', 'من أين جاء التفاعل')} list={children}
            scene={into.length + out.length ? <Flow core={{ value: num(totals.engagement), label: tr('likes, comments and shares', 'إعجاب وتعليق ومشاركة') }} into={into} out={out} names={[tr('From the channels', 'من القنوات'), tr('To the best posts', 'إلى أفضل المنشورات')]} picked={item?.id} onPick={pick} /> : <p className="rounded-3xl border border-dashed border-carbon-200 px-5 py-10 text-center text-body-sm text-carbon-500">{tr('Once posts are published and their networks share the numbers, they are drawn here.', 'بعد نشر المنشورات ووصول أرقامها من الشبكات، تُرسم هنا.')}</p>}
            panel={<Details item={item} eyebrow={item?.id.startsWith('c') && into.includes(item) ? tr('Channel', 'القناة') : tr('Post', 'المنشور')}>{!item && <p className="text-body-sm text-carbon-500">{tr('No numbers in this period yet.', 'لا أرقام في هذه الفترة بعد.')}</p>}</Details>}
        />
    );
}
