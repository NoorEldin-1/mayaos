'use client';

import { AlertTriangle, CheckCircle2, CircleHelp } from 'lucide-react';
import { useEffect } from 'react';
import MarketingLayout, { MarketingHero } from '@components/Landing/MarketingLayout';
import { Container, SiteCard } from '@components/Landing/ui';
import { cn } from '@/lib/utils';
import { Badge, isoToday, Loading, Option, Row, useApi, useWords } from '@/modules/kit';

const PARTS: readonly Option[] = [['site', ['Website and app', 'الموقع والتطبيق']], ['api', ['Data and connections (API)', 'البيانات والربط (API)']], ['database', ['Database', 'قاعدة البيانات']], ['queue', ['Scheduled work', 'الأعمال المجدولة']]];
const STATES: readonly Option[] = [['investigating', ['Looking into it', 'جارٍ الفحص']], ['monitoring', ['Fixed, watching', 'تم الإصلاح ونتابع']], ['resolved', ['Resolved', 'تم الحل']]];
const DAYS = 90;

function Days({ days }: { days: Row[] }) {
    const { tr, day, num } = useWords();
    const cells = Array.from({ length: DAYS }, (_, i) => isoToday(i - DAYS + 1)).map((d) => ({ d, seen: days.find((x) => x.day === d) }));
    const worst = cells.filter((c) => c.seen?.failures).length;
    return (
        <div role="img" aria-label={worst ? tr(`Failed checks on ${num(worst)} days`, `فحوص فاشلة في ${num(worst)} أيام`) : tr('No failed checks', 'لا توجد فحوص فاشلة')} className="flex h-8 gap-px sm:gap-0.5">
            {cells.map(({ d, seen }) => {
                const share = seen ? seen.failures / seen.checks : null;
                return <span key={d} title={`${day(d)}: ${share === null ? tr('not measured', 'لم يُقَس') : share ? tr(`${num(seen!.failures)} of ${num(seen!.checks)} checks failed`, `فشل ${num(seen!.failures)} من ${num(seen!.checks)} فحص`) : tr('fine', 'سليم')}`} className={cn('min-w-0 flex-1 rounded-sm', share === null ? 'bg-carbon-200' : share === 0 ? 'bg-success' : share < 0.05 ? 'bg-warning' : 'bg-error')} />;
            })}
        </div>
    );
}

export default function Status() {
    const { tr, t, num, moment, label } = useWords();
    const { data, error, reload } = useApi<Row>('/api/public/status');
    useEffect(() => {
        const timer = setInterval(() => !document.hidden && reload(), 60_000);
        return () => clearInterval(timer);
    }, [reload]);
    const title = t('site.nav.status');
    const Icon = data?.ok && !error ? CheckCircle2 : AlertTriangle;
    return (
        <MarketingLayout title={title} description={tr('Is MayaOS working right now?', 'هل تعمل MayaOS الآن؟')}>
            <MarketingHero eyebrow={title} title={tr('Is MayaOS working?', 'هل تعمل MayaOS الآن؟')} subtitle={tr('Checked every five minutes. This page refreshes by itself.', 'نفحصها كل خمس دقائق، وتتحدث هذه الصفحة تلقائيًا.')} />
            <Container size="sm" className="space-y-5 pb-24 pt-6 text-start">
                {!data ? <Loading error={error && tr('The status could not be read. If the app does not open either, we are probably having a problem.', 'تعذرت قراءة الحالة. إذا كان التطبيق لا يفتح أيضًا فغالبًا لدينا مشكلة.')} reload={reload} /> : <>
                    <div role="status" className={cn('flex items-center gap-3 rounded-2xl border p-5', data.ok && !error ? 'border-success-border bg-success-bg' : 'border-warning-border bg-warning-bg')}>
                        <Icon className={cn('shrink-0', data.ok && !error ? 'text-success' : 'text-warning')} />
                        <div><p className="font-semibold text-carbon-900">{error ? tr('The newest state could not be read', 'تعذرت قراءة أحدث حالة') : data.ok ? tr('Everything is working', 'كل شيء يعمل') : tr('Something is not working as it should', 'هناك شيء لا يعمل كما يجب')}</p>{data.checked_at && <p className="text-body-sm text-carbon-600">{tr('Last check', 'آخر فحص')}: {moment(data.checked_at)}</p>}</div>
                    </div>
                    <SiteCard className="divide-y divide-carbon-200 px-6">{data.parts.map((p: Row) => (
                        <div key={p.part} className="space-y-3 py-5">
                            <div className="flex items-center justify-between gap-3"><h2 className="font-semibold text-carbon-900">{label(PARTS, p.part)}</h2>{p.part === 'queue' && data.background === null && p.ok ? <Badge><CircleHelp size={12} className="me-1" />{tr('Not measured yet', 'لم يُقَس بعد')}</Badge> : <Badge tone={p.ok && !(p.part === 'queue' && data.background === false) ? 'good' : 'bad'}>{p.ok && !(p.part === 'queue' && data.background === false) ? tr('Working', 'يعمل') : tr('Not working', 'لا يعمل')}</Badge>}</div>
                            <Days days={p.days} />
                            <p className="flex justify-between text-xs text-carbon-500"><span>{tr(`${DAYS} days ago`, `قبل ${DAYS} يومًا`)}</span><span>{p.uptime === null ? tr('Not measured yet', 'لم يُقَس بعد') : tr(`${num(p.uptime, 2)}% of checks passed`, `نجح ${num(p.uptime, 2)}% من الفحوص`)}</span><span>{tr('Today', 'اليوم')}</span></p>
                        </div>
                    ))}</SiteCard>
                    <section className="space-y-3 pt-6">
                        <h2 className="font-display text-h3 text-carbon-900">{tr('Incidents', 'الأعطال')}</h2>
                        {data.incidents.length ? data.incidents.map((i: Row) => (
                            <SiteCard key={i.id} className="p-5">
                                <div className="flex flex-wrap items-center justify-between gap-2"><h3 dir="auto" className="min-w-0 font-semibold">{tr(i.title, i.title_ar || i.title)}</h3><Badge tone={i.state === 'resolved' ? 'good' : 'warn'}>{label(STATES, i.state)}</Badge></div>
                                <p className="mt-1 text-xs text-carbon-500">{moment(i.started_at)}{i.resolved_at && ` – ${moment(i.resolved_at)}`}</p>
                                <p dir="auto" className="mt-3 whitespace-pre-line text-body-sm leading-relaxed text-carbon-600">{tr(i.body, i.body_ar || i.body)}</p>
                            </SiteCard>
                        )) : <p className="text-body-sm text-carbon-500">{tr('No incidents reported in the last 90 days.', 'لم تُسجل أعطال خلال آخر 90 يومًا.')}</p>}
                    </section>
                </>}
            </Container>
        </MarketingLayout>
    );
}
