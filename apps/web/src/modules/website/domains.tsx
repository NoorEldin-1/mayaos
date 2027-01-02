'use client';

/** The domains of the business, and who visits its sites. */
import { Select } from '@components/Controls';
import axios from 'axios';
import { Check, Copy, Globe, RefreshCw, RotateCcw, ShieldCheck, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Bars, Columns, Empty, inputClass, Loading, post, Row, Tone, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from '../kit';
import { UrlForm } from '../website';

const STATES: Record<string, { name: Words; tone: Tone }> = {
    verifying: { name: ['Not verified yet', 'لم يُثبت بعد'], tone: 'warn' }, verified: { name: ['Verified', 'مُثبت'], tone: 'info' }, dns_pending: { name: ['Waiting for DNS', 'في انتظار DNS'], tone: 'warn' },
    ssl_pending: { name: ['Waiting for the certificate', 'في انتظار شهادة الأمان'], tone: 'warn' }, live: { name: ['Works', 'يعمل'], tone: 'good' },
};

export function Code({ label, value }: { label: string; value: string }) {
    const { tr } = useWords();
    const [copied, setCopied] = useState(false);
    return (
        <div>
            <p className="mb-1 text-body-sm font-medium">{label}</p>
            <div className="flex items-start gap-2 rounded-lg border border-carbon-200 bg-carbon-50 p-2">
                <code dir="ltr" className="min-w-0 flex-1 self-center text-start text-xs [overflow-wrap:anywhere]">{value}</code>
                <Button type="button" size="sm" variant="secondary" aria-label={`${tr('Copy', 'نسخ')}: ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? <Check size={14} /> : <Copy size={14} />}</Button>
            </div>
        </div>
    );
}

/** Asked for a domain in two places: to give a site its address, and to count the visitors of a site that is elsewhere. */
function Connect({ title, sub, reload }: { title: string; sub: string; reload: () => void }) {
    const { tr } = useWords();
    const { busy, run } = useRun();
    const [turn, setTurn] = useState(0);
    return <Panel title={title} sub={sub}><UrlForm key={turn} submit={tr('Connect', 'ربط')} busy={busy === 'connect'} onSubmit={(domain) => void run('connect', () => post('/api/website/domains', { domain }), tr('Now show that it is yours.', 'أثبت الآن أنه ملكك.')).then((r) => { if (r) { setTurn((n) => n + 1); reload(); } })} /></Panel>;
}

export function Domains() {
    const { tr } = useWords();
    const admin = useIsAdmin();
    const { data, error, reload } = useApi<Row>('/api/website/domains');
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.access.hosting) return <Empty icon={<Globe size={20} />} text={tr('Publishing on domains is closed for this workspace. Ask the platform admin to open it.', 'النشر على الدومينات مغلق لمساحة العمل هذه. اطلب من مدير المنصة فتحه.')} />;
    return (
        <div className="space-y-5">
            {admin && <Connect title={tr('Connect a domain', 'اربط دومينًا')} sub={tr('A site you publish can then open on your own address.', 'يمكن بعدها أن يفتح موقعك المنشور على عنوانك الخاص.')} reload={reload} />}
            {!data.setup.server_ip && <p role="status" className="rounded-xl bg-warning-bg p-4 text-body-sm">{tr('Setup needed: the address of the server is not set on this platform yet, so a domain can be verified but cannot point here. Sites open on our address meanwhile.', 'يلزم إعداد: عنوان الخادم غير مضبوط على هذه المنصة بعد، لذلك يمكن إثبات الدومين ولا يمكن توجيهه إلى هنا. تفتح المواقع على عنواننا حتى ذلك الحين.')}</p>}
            {!data.domains.length ? <Empty icon={<Globe size={20} />} text={tr('No domains are connected.', 'لا توجد دومينات مربوطة.')} /> : data.domains.map((d: Row) => <Domain key={d.id} row={d} setup={data.setup} reload={reload} />)}
        </div>
    );
}

function Proof({ row, reload, snippet }: { row: Row; reload: () => void; snippet?: boolean }) {
    const { tr } = useWords();
    const { busy, run, notice } = useRun();
    return (
        <div className="space-y-4">
            <p className="text-body-sm text-carbon-600">{tr('Do one of these two, then verify.', 'نفّذ واحدة من الطريقتين ثم اضغط إثبات.')}</p>
            <Code label={tr('A TXT record on the domain itself (@)', 'سجل TXT على الدومين نفسه (@)')} value={row.txt} />
            <Code label={tr('Or this tag in the head of its home page', 'أو هذا الوسم في head الصفحة الرئيسية')} value={row.meta_tag} />
            {snippet && <Code label={tr('And this line on every page, to count visitors', 'وهذا السطر في كل صفحة لعدّ الزوار')} value={row.snippet} />}
            <Button size="sm" variant="secondary" aria-label={`${tr('Verify', 'إثبات')} ${row.domain}`} loading={busy === 'verify'} onClick={() => void run('verify', () => post(`/api/website/domains/${row.id}/verify`)).then((r) => { if (!r) return; notice(r.verified ? tr('The domain is yours.', 'ثبت أن الدومين ملكك.') : tr('The proof was not found yet. A new DNS record can take up to an hour to be seen.', 'لم يُعثر على الإثبات بعد. قد يستغرق ظهور سجل DNS الجديد حتى ساعة.'), r.verified); reload(); })}><ShieldCheck size={15} />{tr('Verify', 'إثبات')}</Button>
        </div>
    );
}

function Domain({ row, setup, reload }: { row: Row; setup: Row; reload: () => void }) {
    const { tr, say, moment } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const state = STATES[row.status] ?? STATES.verifying;
    const act = (what: string, done?: string) => void run(what, () => post(`/api/website/domains/${row.id}/${what}`), done).then(reload);
    const pointed = row.status === 'live' || row.status === 'ssl_pending';
    return (
        <Panel title={<span dir="ltr" className="[overflow-wrap:anywhere]">{row.domain}</span>} sub={row.last_checked_at ? tr(`Checked ${moment(row.last_checked_at)}`, `آخر فحص ${moment(row.last_checked_at)}`) : undefined} action={<Badge tone={state.tone}>{say(state.name)}</Badge>} bodyClassName="space-y-4 p-5">
            {!row.verified ? admin && <Proof row={row} reload={reload} /> : (
                <>
                    {!pointed && setup.server_ip && (
                        <div className="space-y-3 text-body-sm">
                            <p className="text-carbon-600">{setup.automatic ? tr('We can set the DNS records for a domain in the connected account. What is there now is kept, so you can go back to it. For any other domain, add these records at its provider.', 'نستطيع ضبط سجلات DNS للدومين الموجود في الحساب المتصل، مع الاحتفاظ بالسجلات الحالية للرجوع إليها. ولأي دومين آخر أضف هذه السجلات عند مزوده.') : tr('Add these two records at the provider of the domain, then check.', 'أضف هذين السجلين عند مزود الدومين ثم اضغط فحص.')}</p>
                            <Code label={tr('A record for @', 'سجل A للاسم @')} value={setup.server_ip} />
                            <Code label={tr('CNAME record for www', 'سجل CNAME للاسم www')} value={`${row.domain}.`} />
                        </div>
                    )}
                    {!row.site_id && <p className="text-body-sm text-carbon-600">{tr('No site is published on it. Choose this domain when you publish a site.', 'لا يوجد موقع منشور عليه. اختر هذا الدومين عند نشر موقع.')}</p>}
                </>
            )}
            {admin && (
                <div className="flex flex-wrap gap-2">
                    {row.verified && setup.automatic && !pointed && <Button size="sm" loading={busy === 'bind'} onClick={() => dialogs.confirm(tr('Set the DNS', 'ضبط DNS'), tr(`The address of ${row.domain} will lead to our server, and whatever opens there now will stop opening. Its mail records do not change.`, `سيقود عنوان ${row.domain} إلى خادمنا، وسيتوقف ما يفتح عليه الآن. لا تتغير سجلات البريد.`), tr('Set the DNS', 'ضبط DNS'), () => post(`/api/website/domains/${row.id}/bind`), reload)}><Globe size={14} />{tr('Set the DNS', 'ضبط DNS')}</Button>}
                    {row.verified && <Button size="sm" variant="secondary" loading={busy === 'check'} onClick={() => act('check')}><RefreshCw size={14} />{tr('Check now', 'افحص الآن')}</Button>}
                    {row.can_restore && <Button size="sm" variant="secondary" onClick={() => dialogs.confirm(tr('Bring back the old DNS', 'استرجاع DNS السابق'), tr(`The records ${row.domain} had before we changed them come back, and the site stops opening on it.`, `تعود السجلات التي كانت على ${row.domain} قبل تغييرها، ويتوقف الموقع عن الفتح عليه.`), tr('Bring them back', 'استرجاع'), () => post(`/api/website/domains/${row.id}/restore`), reload)}><RotateCcw size={14} />{tr('Bring back the old DNS', 'استرجاع DNS السابق')}</Button>}
                    <Button size="sm" variant="ghost" aria-label={`${tr('Delete', 'حذف')} ${row.domain}`} onClick={() => dialogs.remove(() => axios.delete(`/api/website/domains/${row.id}`), row.domain, reload)}><Trash2 size={14} />{tr('Remove', 'إزالة')}</Button>
                </div>
            )}
        </Panel>
    );
}

export function Visitors() {
    const { tr, num, day } = useWords();
    const admin = useIsAdmin();
    const domains = useApi<Row>('/api/website/domains');
    const sites = useApi<Row>(domains.data?.access.analytics ? '/api/website/builder' : null);
    const [of, setOf] = useState('');
    const { data, error, reload } = useApi<Row>(domains.data?.access.analytics ? `/api/website/analytics?${of}` : null);
    if (!domains.data) return <Loading error={domains.error} reload={domains.reload} />;
    if (!domains.data.access.analytics) return <Empty icon={<Users size={20} />} text={tr('Counting visitors is closed for this workspace. Ask the platform admin to open it.', 'عدّ الزوار مغلق لمساحة العمل هذه. اطلب من مدير المنصة فتحه.')} />;
    const outside: Row[] = domains.data.domains;
    const list = (rows: { name: string; count: number }[]) => rows.map((r) => ({ name: r.name, value: r.count, text: num(r.count) }));
    return (
        <div className="space-y-5">
            {!data ? <Loading error={error} reload={reload} /> : (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="font-display text-lg font-bold">{tr('Last 30 days', 'آخر 30 يومًا')}</h2>
                        <Select aria-label={tr('Which site', 'أي موقع')} value={of} onChange={(e) => setOf(e.target.value)} className={cn(inputClass, 'h-9 w-auto max-w-full')}>
                            <option value="">{tr('All sites', 'كل المواقع')}</option>
                            {(sites.data?.sites ?? []).map((s: Row) => <option key={s.id} value={`site=${s.id}`}>{s.name}</option>)}
                            {outside.filter((d) => d.verified).map((d) => <option key={d.id} value={`domain=${d.id}`}>{d.domain}</option>)}
                        </Select>
                    </div>
                    {!data.pageviews ? <Empty icon={<Users size={20} />} text={tr('No visits yet. They are counted once a site is published, or a connected site has our line in its pages. We keep no address and no cookies.', 'لا توجد زيارات بعد. تُحسب بعد نشر موقع، أو عند وضع السطر الخاص بنا في صفحات موقع مربوط. لا نحتفظ بأي عنوان ولا ملفات تعريف.')} /> : (
                        <>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3"><KpiCard label={tr('Visitors', 'الزوار')} value={num(data.visitors)} /><KpiCard label={tr('Pages opened', 'مشاهدات الصفحات')} value={num(data.pageviews)} /><KpiCard label={tr('Leads and conversions', 'العملاء والتحويلات')} value={num(data.conversions)} /></div>
                            <Panel title={tr('Day by day', 'يومًا بيوم')}><Columns title={tr('Visits by day', 'الزيارات باليوم')} series={[tr('Pages opened', 'مشاهدات الصفحات'), tr('Visitors', 'الزوار')]} rows={data.days.map((d: Row) => ({ name: day(d.day), values: [d.views, d.visitors] }))} format={(n) => num(n)} /></Panel>
                            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                                <Panel title={tr('Most opened pages', 'أكثر الصفحات زيارة')}><Bars rows={list(data.top_pages.map((p: Row) => ({ name: p.path, count: p.count })))} empty={tr('Nothing yet.', 'لا شيء بعد.')} /></Panel>
                                <Panel title={tr('Where they came from', 'من أين جاؤوا')}><Bars rows={list(data.top_sources.map((s: Row) => ({ name: s.host, count: s.count })))} empty={tr('Nobody came through a link on another site.', 'لم يأتِ أحد من رابط في موقع آخر.')} /></Panel>
                            </div>
                        </>
                    )}
                </>
            )}
            {admin && <Connect title={tr('Count the visitors of another site', 'عدّ زوار موقع آخر')} sub={tr('For a site of yours that was not built here.', 'لموقع تملكه ولم يُبنَ هنا.')} reload={domains.reload} />}
            {admin && outside.map((d) => (
                <Panel key={d.id} title={<span dir="ltr" className="[overflow-wrap:anywhere]">{d.domain}</span>} action={<Badge tone={d.verified ? 'good' : 'warn'}>{d.verified ? tr('Connected', 'مربوط') : tr('Not verified yet', 'لم يُثبت بعد')}</Badge>}>
                    {d.verified ? <Code label={tr('Put this line on every page you want to count', 'ضع هذا السطر في كل صفحة تريد عدّ زوارها')} value={d.snippet} /> : <Proof row={d} reload={domains.reload} snippet />}
                </Panel>
            ))}
        </div>
    );
}
