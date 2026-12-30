'use client';

/** The floor: what waits at each stage, who holds it, the scanner, and the jobs that need a person and a time. */
import { Camera, CameraOff, ScanLine, Users } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import KpiCard from '@components/UI/KpiCard';
import Panel from '@components/UI/Panel';
import { usePage } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { Empty, inputClass, Loading, Row, useApi, useDialogs, useIsAdmin, useRun, useWords, Words } from '../../kit';
import { messageOf } from '../../messages';
import { useAction } from '../list';
import { orders } from '../store';
import { Table } from '../table';
import { Labels, PickingList } from './print';
import { STAGE, STATUS, StatusBadge } from './words';

const HINT: Record<string, Words> = {
    picking: ['Take an order, collect its items, then mark it as picked.', 'استلم الطلب، اجمع أصنافه، ثم علّمه كمُجمّع.'], packing: ['Take it, box the items, then mark it as packed.', 'استلمه، غلّف الأصناف، ثم علّمه كمُغلّف.'],
    shipping: ['Take it, then mark it as shipped when it leaves the warehouse.', 'استلمه، ثم علّمه كمشحون عند خروجه من المستودع.'], delivery: ['Take it, then confirm that it was handed over.', 'استلمه، ثم أكد تسليمه للعميل.'],
};
const DONE: Record<string, Words> = { picking: ['Picked', 'تم التجميع'], packing: ['Packed', 'تم التغليف'], shipping: ['Shipped', 'تم الشحن'], delivery: ['Delivered', 'تم التسليم'] };
const JOB: Record<string, Words> = { requested: ['Schedule', 'تحديد الموعد'], scheduled: ['Start', 'بدء'], in_progress: ['Complete', 'إنهاء'] };

/** What a <input type="datetime-local"> wants: the reader's own time, not the one of the server. */
const local = (iso: string | null): string => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

interface Detector { detect: (from: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type Reader = new (options: { formats: string[] }) => Detector;

/** A scanner types the code and presses Enter. A phone reads it with its camera, where the browser can. */
function Scanner({ onDone }: { onDone: () => void }) {
    const { tr, lang, label, num } = useWords();
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [said, setSaid] = useState<{ good: boolean; text: string } | null>(null);
    const [watching, setWatching] = useState(false);
    const [canWatch, setCanWatch] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const video = useRef<HTMLVideoElement>(null);
    const sending = useRef(false);
    const last = useRef({ code: '', at: 0 });
    useEffect(() => setCanWatch('BarcodeDetector' in window && Boolean(navigator.mediaDevices)), []);
    const send = useCallback(async (text: string) => {
        const wanted = text.trim();
        if (!wanted || sending.current) return;
        sending.current = true;
        setBusy(true);
        try {
            const { order, scanned: s, advanced, to } = await orders('procedure.scan', { code: wanted });
            const box = s.parcelNo ? tr(`parcel ${num(s.parcelNo)}, ${num(s.done)} of ${num(s.total)}`, `الطرد ${num(s.parcelNo)}، تم ${num(s.done)} من ${num(s.total)}`) : '';
            setSaid({ good: true, text: advanced ? `${order.orderNumber}: ${label(STATUS, to)}.` : s.repeated ? `${order.orderNumber}: ${tr('already scanned,', 'مُسح من قبل،')} ${box}.` : `${order.orderNumber}: ${box}.` });
            onDone();
        } catch (error) {
            setSaid({ good: false, text: messageOf(error, lang) });
        } finally {
            sending.current = false;
            setBusy(false);
            setCode('');
            input.current?.focus({ preventScroll: true });
        }
    }, [label, lang, num, onDone, tr]);
    const latest = useRef(send);
    latest.current = send;
    useEffect(() => {
        if (!watching) return;
        let stream: MediaStream | null = null;
        let timer: ReturnType<typeof setTimeout>;
        let live = true;
        const reader = new (window as unknown as { BarcodeDetector: Reader }).BarcodeDetector({ formats: ['qr_code', 'code_128'] });
        const look = async () => {
            if (!live) return;
            const found = video.current?.readyState === 4 ? (await reader.detect(video.current).catch(() => []))[0]?.rawValue : undefined;
            // A label stays in front of the camera for a while, and counts once.
            if (found && (found !== last.current.code || Date.now() - last.current.at > 4000)) { last.current = { code: found, at: Date.now() }; await latest.current(found); }
            timer = setTimeout(() => void look(), 300);
        };
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then((s) => {
            stream = s;
            if (!live || !video.current) { s.getTracks().forEach((t) => t.stop()); return; }
            video.current.srcObject = s;
            void video.current.play().then(look, () => undefined);
        }, () => { setWatching(false); setSaid({ good: false, text: lang === 'ar' ? 'لم يسمح المتصفح باستخدام الكاميرا.' : 'The browser did not allow the camera.' }); });
        return () => { live = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
    }, [watching, lang]);
    return (
        <Panel title={tr('Scan', 'المسح')} sub={tr('Scan the label of a parcel. The last one moves the order on. After picking, the number of the order is enough.', 'امسح ملصق الطرد، وآخر طرد ينقل الطلب للمرحلة التالية. بعد التجميع يكفي رقم الطلب.')}>
            <form onSubmit={(e: FormEvent) => { e.preventDefault(); void send(code); }} className="flex flex-wrap gap-2">
                <input ref={input} dir="ltr" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={200} value={code} onChange={(e) => setCode(e.target.value)} aria-label={tr('Label code or order number', 'كود الملصق أو رقم الطلب')} placeholder="SO-2026-00001" className={cn(inputClass, 'h-10 flex-1 basis-40 font-mono rtl:text-right')} />
                <Button type="submit" loading={busy}><ScanLine size={16} />{tr('Scan', 'مسح')}</Button>
                {canWatch && <Button type="button" variant="secondary" onClick={() => setWatching(!watching)}>{watching ? <CameraOff size={16} /> : <Camera size={16} />}{watching ? tr('Stop the camera', 'إيقاف الكاميرا') : tr('Use the camera', 'استخدام الكاميرا')}</Button>}
            </form>
            {watching && <video ref={video} muted playsInline aria-label={tr('Camera', 'الكاميرا')} className="mt-3 aspect-video w-full max-w-md rounded-xl bg-black object-cover" />}
            <p role="status" aria-live="assertive" className={cn('mt-3 text-body-sm font-medium empty:hidden', said?.good === false ? 'text-red-800 dark:text-red-300' : 'text-green-800 dark:text-green-300')}>{said?.text}</p>
        </Panel>
    );
}

function Grants({ onDone }: { onDone: () => void }) {
    const { tr, lang, say } = useWords();
    const { close, leave, touch } = useModalStore();
    const { data, error, reload } = useAction('procedure.grants', {});
    const [picked, setPicked] = useState<Record<string, string[]>>({});
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    if (!data) return <Loading error={error} reload={reload} />;
    const of = (m: Row): string[] => picked[m.id] ?? m.stages;
    const save = async () => {
        setBusy(true);
        try {
            for (const [userId, stages] of Object.entries(picked)) await orders('procedure.setGrants', { userId, stages });
            close();
            onDone();
        } catch (e) {
            setProblem(messageOf(e, lang));
            setBusy(false);
        }
    };
    const nobody = data.members.every((m: Row) => !of(m).length);
    return (
        <div className="space-y-5">
            <p className="text-body-sm text-carbon-600">{nobody ? tr('Nobody is chosen, so everybody works at every stage.', 'لم يُحدد أحد، فالجميع يعمل في كل المراحل.') : tr('Only those chosen here see a stage and take its orders. This includes you.', 'لا يرى المرحلة ولا يستلم طلباتها إلا من حُدد هنا، وأنت منهم.')}</p>
            <ul className="divide-y divide-carbon-100">
                {data.members.map((m: Row) => (
                    <li key={m.id} className="py-3">
                        <fieldset><legend dir="auto" className="mb-2 text-body-sm font-medium text-carbon-900">{m.name}</legend>
                            <div className="flex flex-wrap gap-x-4 gap-y-2">{STAGE.map(([s, w]) => <label key={s} className="flex items-center gap-2 text-body-sm text-carbon-700"><input type="checkbox" className="size-4 accent-pulse-600" checked={of(m).includes(s)} onChange={(e) => { touch(); setPicked((p) => ({ ...p, [m.id]: e.target.checked ? [...of(m), s] : of(m).filter((x) => x !== s) })); }} />{say(w)}</label>)}</div>
                        </fieldset>
                    </li>
                ))}
            </ul>
            {problem && <p role="alert" className="text-body-sm text-error">{problem}</p>}
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={leave}>{tr('Cancel', 'إلغاء')}</Button><Button loading={busy} disabled={!Object.keys(picked).length} onClick={() => void save()}>{tr('Save', 'حفظ')}</Button></div>
        </div>
    );
}

function Jobs({ jobs, reload }: { jobs: Row[]; reload: () => void }) {
    const { tr, say } = useWords();
    const { busy, run } = useRun();
    const { data: team } = useApi<Row>('/api/team');
    const people: Row[] = (team?.members ?? []).filter((m: Row) => !m.disabled).map((m: Row) => m.user);
    // A date that is half typed is not sent, and does not jump back when the list is read again.
    const [typed, setTyped] = useState<Record<string, string>>({});
    const work = (job: Row, action: string, input: object, text: string) => run(job.lineId, () => orders(action, { lineId: job.lineId, ...input }), text).then((r) => { if (r) reload(); return r; });
    const time = async (job: Row) => {
        const next = typed[job.lineId];
        if (await work(job, 'procedure.assign', { scheduledAt: next ? new Date(next).toISOString() : null }, tr('The time was saved.', 'تم حفظ الموعد.'))) setTyped(({ [job.lineId]: _, ...rest }) => rest);
    };
    const box = cn(inputClass, 'h-9');
    return (
        <Panel title={tr('Service jobs', 'أعمال الخدمات')} sub={tr('Give each job a person and a time, then start and complete it.', 'حدد لكل عمل شخصًا وموعدًا، ثم ابدأه وأنهِه.')}>
            <ul className="divide-y divide-carbon-100">
                {jobs.map((j) => {
                    const at = local(j.scheduledAt);
                    const now = typed[j.lineId] ?? at;
                    return (
                        <li key={j.lineId} className="flex flex-wrap items-end gap-3 py-4 first:pt-0 last:pb-0">
                            <div className="min-w-0 flex-1 basis-48"><p dir="auto" className="font-medium text-carbon-900 [overflow-wrap:anywhere]">{j.name}</p><p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-carbon-500"><span dir="ltr">{j.orderNumber}</span><span dir="auto">{j.customerName}</span><StatusBadge value={j.jobStatus} /></p></div>
                            <label className="min-w-0 flex-1 basis-36 text-xs text-carbon-500">{tr('Assigned to', 'المسؤول')}<select aria-label={`${tr('Assigned to', 'المسؤول')} ${j.name}`} disabled={busy === j.lineId} value={j.assigneeId ?? ''} onChange={(e) => void work(j, 'procedure.assign', { assigneeId: e.target.value || null }, tr(`${j.name} was updated.`, `تم تحديث «${j.name}».`))} className={cn(box, 'mt-1')}><option value="">{tr('Nobody', 'لا أحد')}</option>{j.assigneeId && !people.some((p) => p.id === j.assigneeId) && <option value={j.assigneeId}>{j.assigneeName}</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                            <label className="min-w-0 flex-1 basis-48 text-xs text-carbon-500">{tr('Time', 'الموعد')}<input type="datetime-local" aria-label={`${tr('Time of', 'موعد')} ${j.name}`} disabled={busy === j.lineId} value={now} onChange={(e) => setTyped((s) => ({ ...s, [j.lineId]: e.target.value }))} className={cn(box, 'mt-1')} /></label>
                            <div className="flex flex-wrap gap-2">
                                {now !== at && <Button size="sm" variant="secondary" loading={busy === j.lineId} aria-label={`${tr('Save the time of', 'حفظ موعد')} ${j.name}`} onClick={() => void time(j)}>{tr('Save time', 'حفظ الموعد')}</Button>}
                                <Button size="sm" loading={busy === j.lineId} aria-label={`${say(JOB[j.jobStatus])} ${j.name} ${j.orderNumber}`} onClick={() => void work(j, 'procedure.advanceJob', {}, tr(`${j.name} moved on.`, `انتقل «${j.name}» للخطوة التالية.`))}>{say(JOB[j.jobStatus])}</Button>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </Panel>
    );
}

export function ProceduresTab({ onStock }: { onStock: () => void }) {
    const { tr, say, label, num, moment } = useWords();
    const admin = useIsAdmin();
    const me = usePage().props.auth.user?.id;
    const dialogs = useDialogs();
    const { busy, run } = useRun();
    const { data, error, reload } = useAction('procedure.queue', {});
    const changed = useCallback(() => { reload(); onStock(); }, [reload, onStock]);
    if (!data) return <Loading error={error} reload={reload} />;
    const act = (o: Row, action: string, input: object, text: string) => void run(o.orderId, () => orders(action, { id: o.orderId, ...input }), text).then((r) => { if (r) changed(); });
    const paper = (o: Row) => void run(o.orderId, () => orders('order.get', { id: o.orderId })).then((r) => { if (r) dialogs.open(tr('Picking list', 'قائمة التجهيز'), <PickingList order={r.order} />, true); });
    const labels = (o: Row) => dialogs.open(`${tr('Labels', 'الملصقات')} · ${o.orderNumber}`, <Labels id={o.orderId} count={o.parcelCount} canChange={['picking', 'packing'].includes(o.status)} onDone={reload} />, true);
    const { kpis: k, queues, stages, serviceQueue } = data;
    const base = [
        { key: 'orderNumber', label: tr('Order', 'الطلب'), cell: (o: Row) => <span dir="ltr" className="font-medium tabular-nums text-carbon-900">{o.orderNumber}</span> },
        { key: 'customer', label: tr('Customer', 'العميل'), cell: (o: Row) => <span dir="auto">{o.customerName}</span> },
        { key: 'items', label: tr('Pieces', 'القطع'), end: true, cell: (o: Row) => num(o.itemCount) },
    ];
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {([['Waiting to be picked', 'بانتظار التجميع', k.awaitingPick], ['Being picked or packed', 'قيد التجميع أو التغليف', k.inProgress], ['Ready to ship', 'جاهز للشحن', k.readyToShip], ['On the road', 'في الطريق', k.onTheRoad], ['Open jobs', 'أعمال مفتوحة', k.openJobs], ['Delivered today', 'سُلّم اليوم', k.deliveredToday]] as const).map(([en, ar, n]) => <KpiCard key={en} accent="neutral" label={tr(en, ar)} value={num(n)} />)}
            </div>
            {admin && <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={() => dialogs.open(tr('Who works at each stage', 'من يعمل في كل مرحلة'), <Grants onDone={reload} />, true)}><Users size={14} />{tr('Who works at each stage', 'من يعمل في كل مرحلة')}</Button></div>}
            {!stages.length && <Empty text={tr('No stage was given to you. Picking, packing, shipping and delivery are given to each person: ask an admin.', 'لم تُحدد لك أي مرحلة. التجميع والتغليف والشحن والتسليم تُحدد لكل شخص، فاطلبها من المسؤول.')} />}
            {queues.length > 0 && <Scanner onDone={changed} />}
            {queues.map((q: Row) => {
                const name = label(STAGE, q.stage);
                return (
                    <section key={q.stage} aria-label={name} className="space-y-3">
                        <div><h2 className="font-display text-body font-bold text-carbon-900">{name} <span className="font-normal tabular-nums text-carbon-500">{num(q.toClaim.length + q.mine.length)}</span></h2><p className="text-body-sm text-carbon-500">{say(HINT[q.stage])}</p></div>
                        {q.mine.length > 0 && (
                            <Table
                                rows={q.mine} idOf={(o) => o.orderId} name={(o) => o.orderNumber}
                                cols={[...base,
                                    { key: 'holder', label: tr('With', 'مع'), cell: (o) => <><span dir="auto">{o.holderName}</span><span className="block text-xs text-carbon-500">{moment(o.claimedAt)}</span>{o.scanned && <span className="block text-xs text-carbon-500">{tr(`${num(o.scanned.done)} of ${num(o.scanned.total)} scanned`, `مُسح ${num(o.scanned.done)} من ${num(o.scanned.total)}`)}</span>}</> },
                                    { key: 'do', label: tr('Action', 'الإجراء'), end: true, cell: (o) => (
                                        <span className="flex flex-wrap justify-end gap-2">
                                            {q.stage === 'picking' && <Button size="sm" variant="ghost" aria-label={`${tr('Picking list', 'قائمة التجهيز')} ${o.orderNumber}`} onClick={() => paper(o)}>{tr('List', 'القائمة')}</Button>}
                                            {(['picking', 'packing'].includes(q.stage) || o.parcelCount > 0) && <Button size="sm" variant="ghost" aria-label={`${tr('Labels', 'الملصقات')} ${o.orderNumber}`} onClick={() => labels(o)}>{tr('Labels', 'الملصقات')}</Button>}
                                            <Button size="sm" variant="secondary" disabled={busy === o.orderId} aria-label={`${tr('Give back', 'ترك')} ${o.orderNumber}`} onClick={() => act(o, 'procedure.release', { stage: q.stage }, tr(`${o.orderNumber} was given back.`, `تُرك الطلب ${o.orderNumber}.`))}>{tr('Give back', 'ترك')}</Button>
                                            {/* A manager sees what others hold and can hand it on. Finishing it is for whoever has it. */}
                                            {o.holderId === me && <Button size="sm" loading={busy === o.orderId} aria-label={`${say(DONE[q.stage])} ${o.orderNumber}`} onClick={() => act(o, 'order.advance', {}, tr(`${o.orderNumber} moved on.`, `انتقل الطلب ${o.orderNumber} للمرحلة التالية.`))}>{say(DONE[q.stage])}</Button>}
                                        </span>
                                    ) },
                                ]}
                            />
                        )}
                        {q.toClaim.length > 0 ? (
                            <Table
                                rows={q.toClaim} idOf={(o) => o.orderId} name={(o) => o.orderNumber}
                                cols={[...base, { key: 'do', label: tr('Action', 'الإجراء'), end: true, cell: (o) => <Button size="sm" loading={busy === o.orderId} aria-label={`${tr('Take', 'استلام')} ${o.orderNumber}`} onClick={() => act(o, 'procedure.claim', { stage: q.stage }, tr(`${o.orderNumber} is yours.`, `الطلب ${o.orderNumber} معك.`))}>{tr('Take', 'استلام')}</Button> }]}
                            />
                        ) : !q.mine.length && <p className="rounded-2xl border border-dashed border-carbon-200 px-4 py-5 text-center text-body-sm text-carbon-500">{tr('Nothing waits here.', 'لا شيء ينتظر هنا.')}</p>}
                    </section>
                );
            })}
            {serviceQueue.length > 0 && <Jobs jobs={serviceQueue} reload={reload} />}
        </div>
    );
}
