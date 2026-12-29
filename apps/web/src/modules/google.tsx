'use client';

import axios from 'axios';
import { Search } from 'lucide-react';
import { useState } from 'react';
import Panel from '@components/UI/Panel';
import { Link } from '@/lib/inertia';
import { Empty, Loading, post, Row, Section, useApi, useIsAdmin, useRun, useWords, Words } from './kit';
import { CHECKS, UrlForm } from './website';

const PROFILE: Record<string, Words> = {
    claimed: ['I own the profile on Google', 'الملف التجاري مُثبت باسمي'], category: ['The right main category', 'الفئة الرئيسية صحيحة'], hours: ['Opening hours are correct', 'مواعيد العمل صحيحة'],
    phone: ['Phone number', 'رقم الهاتف'], website: ['Website link', 'رابط الموقع'], photos: ['10 photos or more', '10 صور أو أكثر'], description: ['Business description', 'وصف النشاط'],
    services: ['Products or services are listed', 'المنتجات أو الخدمات مضافة'], posts: ['A post in the last month', 'منشور خلال آخر شهر'],
};
const PARTS: [string, Words, string][] = [
    ['reviews', ['Reviews', 'التقييمات'], '/reputation-intelligence#reviews'], ['seo', ['Search (SEO)', 'محركات البحث'], '/website'], ['profile', ['Business Profile', 'الملف التجاري'], ''], ['local', ['Local search', 'البحث المحلي'], '/website'],
];

export default function Google() {
    const { tr, say, day, num, lang } = useWords();
    const admin = useIsAdmin();
    const { data, error, reload } = useApi<Row>('/api/google/score');
    const { busy, run } = useRun();
    const last = data?.history[0];
    // Shown at once; the server's answer follows.
    const [ticks, setTicks] = useState<Row>({});
    const tick = (key: string, on: boolean) => {
        const next = { ...data!.checklist, ...ticks, [key]: on };
        setTicks(next);
        void run('tick', () => axios.put('/api/google/checklist', next)).then((saved) => { if (!saved) setTicks({}); reload(); });
    };
    return (
        <Section module="google-scoring">
            {() => (!data ? <Loading error={error} reload={reload} /> : (
                <div className="space-y-5">
                    <Panel title={tr('Measure now', 'قِس الآن')} sub={tr('Reviews 35%, search 25%, profile 25%, local 15%. A part without data counts as zero.', 'التقييمات 35%، محركات البحث 25%، الملف التجاري 25%، البحث المحلي 15%. والجزء الذي بلا بيانات يُحسب صفرًا.')}>
                        <UrlForm initial={last?.url ?? data.website ?? ''} submit={tr('Measure', 'قِس')} busy={busy === 'score'} onSubmit={(url) => void run('score', () => post('/api/google/score', { url, language: lang })).then(reload)} />
                    </Panel>
                    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
                        <div className="space-y-5 lg:col-span-2">
                            {!last ? <Empty icon={<Search size={20} />} text={tr('Tick what your Google profile has, add your Google reviews in Reputation Intelligence, then measure.', 'علّم على ما يتوفر في ملفك على جوجل، وأضف تقييمات جوجل في قسم ذكاء السمعة، ثم قِس.')} /> : (
                                <>
                                    <Panel>
                                        <div className="flex flex-wrap items-end justify-between gap-3">
                                            <p className="font-display text-5xl font-bold tabular-nums">{last.total}<span className="text-body-lg font-medium text-carbon-500"> / 100</span></p>
                                            {data.history[1] && <p className="text-body-sm text-carbon-600">{tr('Last time', 'المرة السابقة')}: <b className="tabular-nums">{data.history[1].total}</b> · {day(data.history[1].created_at)}</p>}
                                        </div>
                                        <ul className="mt-6 space-y-4">
                                            {PARTS.map(([key, name, href]) => {
                                                const p = last.parts[key];
                                                return (
                                                    <li key={key}>
                                                        <div className="mb-1 flex justify-between gap-3 text-body-sm"><span>{href ? <Link href={href} className="underline underline-offset-4">{say(name)}</Link> : say(name)} <span className="text-carbon-500">· {p.weight}%</span></span><b className="tabular-nums">{p.score}</b></div>
                                                        <div className="h-2 rounded-e bg-carbon-100"><div className="h-2 rounded-e bg-carbon-700" style={{ width: `${p.score}%` }} /></div>
                                                        {key === 'reviews' && <p className="mt-1 text-xs text-carbon-500">{p.count ? tr(`${num(p.average, 1)} stars from ${p.count} reviews, ${p.replied}% answered`, `${num(p.average, 1)} نجوم من ${p.count} تقييم، وتم الرد على ${p.replied}%`) : tr('No Google reviews were added yet.', 'لم تُضف تقييمات من جوجل بعد.')}</p>}
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </Panel>
                                    <Panel title={tr('Fix next', 'ما يجب إصلاحه')}>
                                        <ul className="list-disc space-y-2 ps-5 text-body-sm text-carbon-700">
                                            {last.parts.profile.missing.map((k: string) => <li key={k}>{tr('Google profile', 'الملف التجاري')}: {say(PROFILE[k])}</li>)}
                                            {last.parts.failed.map((k: string) => <li key={k}>{say(CHECKS[k].fix)}</li>)}
                                            {!last.parts.profile.missing.length && !last.parts.failed.length && <li>{tr('Nothing. Keep asking happy customers for reviews.', 'لا شيء. استمر في طلب التقييمات من عملائك السعداء.')}</li>}
                                        </ul>
                                    </Panel>
                                </>
                            )}
                        </div>
                        <Panel title={tr('Your Google profile', 'ملفك على جوجل')} sub={tr('Tick what is true. Google shows this only to the owner, so it cannot be read for you.', 'علّم على ما هو صحيح. جوجل يعرض هذا للمالك فقط، فلا يمكن قراءته نيابة عنك.')}>
                            <ul className="space-y-3">
                                {data.items.map((k: string) => <li key={k}><label className="flex items-start gap-2.5 text-body-sm"><input type="checkbox" disabled={!admin || busy === 'tick'} checked={Boolean(ticks[k] ?? data.checklist[k])} onChange={(e) => tick(k, e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-pulse-600" />{say(PROFILE[k])}</label></li>)}
                            </ul>
                        </Panel>
                    </div>
                </div>
            ))}
        </Section>
    );
}
