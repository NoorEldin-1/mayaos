'use client';

import { Plus, Radio, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Badge, Bars, Empty, Loading, Row, Tone, useApi, useDialogs, useIsManager, useRun, useWords } from '../kit';
import { PLACES, reputation, SOURCES } from './parts';

const STATE: Record<string, { tone: Tone; words: [string, string]; hint: [string, string] }> = {
    synced: { tone: 'good', words: ['Read from here', 'يُقرأ من هنا'], hint: ['Comments under your latest posts are read when you press the button.', 'تُقرأ التعليقات على أحدث منشوراتك عند الضغط على الزر.'] },
    needs_connection: { tone: 'warn', words: ['Needs a connection', 'يحتاج إلى ربط'], hint: ['Connect the account in Integrations, or import the reviews from a file.', 'اربط الحساب من صفحة الربط، أو استورد التقييمات من ملف.'] },
    by_hand: { tone: 'neutral', words: ['By hand', 'يدوي'], hint: ['This place cannot be read by itself. Add its reviews by hand or import a file.', 'لا يمكن قراءة هذا المكان تلقائيًا. أضف تقييماته يدويًا أو استورد ملفًا.'] },
};

/** Where people write about the business, and how well the business reaches them. */
export default function Places() {
    const { tr, say, num, label, moment, lang } = useWords();
    const manager = useIsManager();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { data, error, reload } = useApi<Row>(`/api/reputation/desk?language=${lang}`);
    if (!data) return <Loading error={error} reload={reload} />;
    const add = () =>
        dialogs.form(tr('Follow a place', 'متابعة مكان'), {
            fields: [
                { name: 'platform', label: ['Platform', 'المنصة'], type: 'select', options: PLACES },
                { name: 'name', label: ['Name', 'الاسم'], required: true, hint: ['For example the name of the page or the branch', 'مثلًا اسم الصفحة أو الفرع'] },
                { name: 'words', label: ['Only texts with these words', 'النصوص التي بها هذه الكلمات فقط'], hint: ['Separate them with commas. Empty means everything.', 'افصل بينها بفاصلة. اتركها فارغة لقراءة كل شيء.'] },
            ],
            submit: tr('Follow', 'متابعة'), save: ({ words, ...rest }: Row) => reputation('add_source', { ...rest, keywords: String(words ?? '').split(/[,،]/).map((w) => w.trim()).filter(Boolean) }),
            onDone: (r: Row) => { notice(r.existing ? tr('You already follow this one.', 'أنت تتابع هذا المكان بالفعل.') : tr('Added.', 'تمت الإضافة.')); reload(); },
        });
    const sync = () => void run('sync', () => reputation('sync_sources')).then((r) => {
        if (!r) return;
        const failed = r.sources.filter((s: Row) => s.state === 'failed').length;
        notice(failed ? tr(`${num(failed)} places did not answer.`, `${num(failed)} مكان لم يستجب.`) : tr(`${num(r.synced)} new comments.`, `${num(r.synced)} تعليق جديد.`), !failed);
        reload();
    });
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <Panel title={tr('Places you follow', 'الأماكن التي تتابعها')} className="lg:col-span-2" action={manager && data.sources.length > 0 && <Button size="sm" onClick={add}><Plus size={15} />{tr('Follow a place', 'متابعة مكان')}</Button>}>
                {!data.sources.length ? <Empty icon={<Radio size={20} />} text={tr('Follow your Facebook page or Instagram account to read what people write under your posts.', 'تابع صفحتك على فيسبوك أو حسابك على إنستجرام لقراءة ما يكتبه الناس على منشوراتك.')} action={manager && <Button onClick={add}><Plus size={16} />{tr('Follow a place', 'متابعة مكان')}</Button>} /> : (
                    <>
                        <ul className="divide-y divide-carbon-100">
                            {data.sources.map((s: Row) => {
                                const state = STATE[s.reading] ?? STATE.by_hand;
                                return (
                                    <li key={s.source_id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0">
                                        <div className="min-w-0 flex-1 basis-56">
                                            <div className="flex flex-wrap items-center gap-2"><b dir="auto" className="text-body-sm">{s.name}</b><span className="text-xs text-carbon-500">{label(SOURCES, s.platform)}</span><Badge tone={state.tone}>{say(state.words)}</Badge></div>
                                            <p className="mt-1 text-pretty text-xs text-carbon-500">{say(state.hint)}{s.reading === 'needs_connection' && s.platform !== 'google' && <> <Link href="/integrations" className="underline underline-offset-2">{tr('Open Integrations', 'فتح صفحة الربط')}</Link></>}</p>
                                            {s.last_error && <p dir="auto" className="mt-1 text-xs text-error">{s.last_error}</p>}
                                            <p className="mt-1 text-xs text-carbon-500">{tr(`${num(s.mentions)} opinions`, `${num(s.mentions)} رأي`)}{s.last_synced_at && ` · ${moment(s.last_synced_at)}`}{s.keywords.length > 0 && ` · ${s.keywords.join(tr(', ', '، '))}`}</p>
                                        </div>
                                        {manager && <Button size="sm" variant="ghost" onClick={() => dialogs.remove(() => reputation('remove_source', { source_id: s.source_id }), s.name, reload)}>{tr('Stop following', 'إلغاء المتابعة')}</Button>}
                                    </li>
                                );
                            })}
                        </ul>
                        {manager && <div className="mt-3 flex justify-end border-t border-carbon-100 pt-4"><Button size="sm" variant="secondary" loading={busy === 'sync'} onClick={sync}><RefreshCw size={15} />{tr('Read them now', 'اقرأها الآن')}</Button></div>}
                    </>
                )}
            </Panel>
            <Panel title={tr('Messages that arrived', 'الرسائل التي وصلت')} sub={tr('Of what you sent in the last 90 days, by channel', 'مما أرسلته في آخر 90 يومًا، حسب القناة')}>
                <Bars of={100} empty={tr('Nothing was sent yet.', 'لم يُرسل شيء بعد.')} rows={data.channels.map((c: Row) => ({ name: c.channel, value: c.delivery_rate || 0.01, text: tr(`${num(c.delivery_rate)}% of ${num(c.total)}${c.failed ? `, ${num(c.failed)} failed` : ''}`, `${num(c.delivery_rate)}% من ${num(c.total)}${c.failed ? `، فشل ${num(c.failed)}` : ''}`) }))} />
            </Panel>
            <Panel title={tr('Beside your competitors', 'مقارنة بالمنافسين')} sub={tr('Average stars', 'متوسط النجوم')}>
                {data.competitors.some((c: Row) => c.rating) ? <Bars of={5} empty="" rows={[...(data.overview.mentions.avg_rating ? [{ name: tr('You', 'أنت'), value: data.overview.mentions.avg_rating, text: `${num(data.overview.mentions.avg_rating)}/5` }] : []), ...data.competitors.filter((c: Row) => c.rating).map((c: Row) => ({ name: c.name, value: c.rating, text: `${num(c.rating)}/5${c.reviews ? tr(` · ${num(c.reviews)} reviews`, ` · ${num(c.reviews)} تقييم`) : ''}` }))]} /> : <p className="text-body-sm text-carbon-500">{tr('Add your competitors and their stars in Google Scoring.', 'أضف منافسيك ونجومهم من قسم تقييم جوجل.')} <Link href="/google-scoring" className="underline underline-offset-2">{tr('Open it', 'فتح القسم')}</Link></p>}
            </Panel>
        </div>
    );
}
