'use client';

/** People who may buy: the list, and the page of one of them. */
import { Select } from '@components/Controls';
import { ArrowRightLeft, FileText, MessageCircle, Sparkles, Trash2, Upload } from 'lucide-react';
import { FormEvent, useState } from 'react';
import Button from '@components/UI/Button';
import { useOnScreen } from '@stores/useOnScreen';
import Panel from '@components/UI/Panel';
import { Dial, Track } from '@components/Scene';
import { useItems } from '@/scenes/rows';
import Tabs from '@components/UI/Tabs';
import { cn } from '@/lib/utils';
import { sales } from './customer';
import { Back, Badge, Bars, Field, inputClass, Loading, Option, Records, Row, Tone, useApi, useDialogs, useRun, useWords, Words } from './kit';
import { LeadImport } from './import/leads';
import { HEAT, LEAD_STATUS, leadCode, SOURCES } from './shared';
import type { Target } from './proposal';

export const TONE: Record<string, Tone> = { hot: 'bad', warm: 'warn', cold: 'neutral', converted: 'good', won: 'good', lost: 'neutral', qualified: 'info' };
export const OUTREACH_CHANNELS: readonly Option[] = [['email', ['Email', 'بريد إلكتروني']], ['whatsapp', ['WhatsApp', 'واتساب']], ['sms', ['SMS', 'رسالة نصية']]];
export const OUTREACH_TYPES: readonly Option[] = [['initial', ['First message', 'رسالة أولى']], ['follow_up', ['Follow-up', 'متابعة']], ['pitch', ['Pitch', 'عرض للمنتج']]];

const FIELDS: Field[] = [
    { name: 'name', label: ['Name', 'الاسم'], required: true, half: true },
    { name: 'company', label: ['Company', 'الشركة'], half: true },
    { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true },
    { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true },
    { name: 'source', label: ['Source', 'المصدر'], type: 'select', options: SOURCES, half: true },
    { name: 'industry', label: ['Industry', 'المجال'], half: true },
    { name: 'notes', label: ['Notes', 'ملاحظات'], type: 'textarea' },
];
const EDIT: Field[] = [...FIELDS.slice(0, 6), { name: 'status', label: ['Status', 'الحالة'], type: 'select', options: LEAD_STATUS }, FIELDS[6]];
const change = (body: Row, lead: Row) => sales('update_lead', { ...body, lead_id: lead.id });

/** What to say when the AI gave nothing. */
export const aiNote = (tr: (en: string, ar: string) => string, r: Row): string =>
    r.ai_error === 'ai_not_configured' ? tr('No AI service is set up yet.', 'لم يتم إعداد خدمة ذكاء اصطناعي بعد.')
        : r.ai_error === 'quota_exhausted' ? tr('The AI service ran out of credit.', 'نفد رصيد خدمة الذكاء الاصطناعي.')
            : tr('The AI did not answer. Try again in a moment.', 'لم يستجب الذكاء الاصطناعي. حاول مرة أخرى بعد قليل.');

/** Lines the system writes about a person, in the words of the reader. Null when the kind already says it all. */
const LINES: [RegExp, (m: string[], say: (options: readonly Option[], value: string) => string) => Words | null][] = [
    [/^Lead (LEAD-\d+) created$/, (m) => [m[1], m[1]]],
    [/^Lead details updated$/, () => null],
    [/^Status: (\w+) → (\w+)$/, (m, say) => [`${say(LEAD_STATUS, m[1])} → ${say(LEAD_STATUS, m[2])}`, `من ${say(LEAD_STATUS, m[1])} إلى ${say(LEAD_STATUS, m[2])}`]],
    [/^AI scored (\d+)\/100 \((\w+)\)$/, (m, say) => [`${m[1]} / 100 · ${say(HEAT, m[2])}`, `${m[1]} من 100 · ${say(HEAT, m[2])}`]],
    [/^(Email|Whatsapp|Sms) (initial|follow up|pitch) message drafted$/, (m, say) => { const text = `${say(OUTREACH_CHANNELS, m[1].toLowerCase())} · ${say(OUTREACH_TYPES, m[2].replace(' ', '_'))}`; return [text, text]; }],
    [/^Proposal v(\d+) sent to (.+)$/, (m) => [`Version ${m[1]}, to ${m[2]}`, `النسخة ${m[1]} إلى ${m[2]}`]],
    [/^Converted to deal \((.+)\)$/, (m) => [m[1], m[1]]],
    [/^Accepted quote #(\d+)$/, (m) => [`Accepted quote #${m[1]}`, `قبِل عرض السعر #${m[1]}`]],
    [/^Became a customer on first settled payment$/, () => ['With the first full payment', 'مع أول دفعة كاملة']],
];
export const EVENTS: readonly Option[] = [
    ['created', ['Lead added', 'أُضيف كعميل محتمل']], ['edited', ['Details changed', 'تغيّرت البيانات']], ['status_changed', ['Status changed', 'تغيّرت الحالة']], ['qualified', ['Scored by the AI', 'قيّمه الذكاء الاصطناعي']],
    ['message_generated', ['Message drafted', 'كُتبت مسودة رسالة']], ['message_sent', ['Message sent', 'أُرسلت رسالة']], ['proposal_sent', ['Proposal sent', 'أُرسل العرض']], ['note_added', ['Note added', 'أُضيفت ملاحظة']],
    ['note', ['Note', 'ملاحظة']], ['call', ['Call', 'مكالمة']], ['meeting', ['Meeting', 'اجتماع']], ['email', ['Email', 'بريد']],
];
/** The title and the text of one line of the history. */
export function useLine() {
    const { say, label } = useWords();
    return (kind: string, content: string | null): { title: string; text: string | null } => {
        const title = kind !== 'converted' ? label(EVENTS, kind) : /^Converted to deal/.test(content ?? '') ? say(['Became a deal', 'تحوّل إلى صفقة']) : say(['Became a customer', 'أصبح عميلًا']);
        // What a person wrote is theirs, and is never read as a line of the system.
        if (['note', 'call', 'meeting', 'email', 'message_sent'].includes(kind)) return { title, text: content };
        if (kind === 'note_added') return { title, text: null };
        for (const [words, tell] of LINES) {
            const m = words.exec(content ?? '');
            if (!m) continue;
            const told = tell(m, label);
            return { title, text: told && say(told) };
        }
        return { title, text: content };
    };
}

export function Leads({ summary, onChanged, open, setOpen, offer, openDeal }: { summary: Row | null; onChanged: () => void; open: string | null; setOpen: (id: string | null) => void; offer: (target: Target) => void; openDeal: (id: string) => void }) {
    const { tr, say, label, num } = useWords();
    const of = useItems();
    const { notice } = useRun();
    const dialogs = useDialogs();
    const [low, setLow] = useState(false);
    if (open) return <Lead id={open} onBack={() => setOpen(null)} onChanged={onChanged} offer={offer} openDeal={openDeal} />;
    const sources: Row[] = summary?.leads.sources ?? [];
    return (
        <div className="space-y-5">
            <Records
                resource="leads" fields={EDIT} addFields={FIELDS} add={['Add a lead', 'إضافة عميل محتمل']} query={low ? 'order=low' : ''} onOpen={(r) => setOpen(r.id)} onChanged={onChanged}
                save={async (body, row) => {
                    if (row) return change(body, row);
                    const made = await sales('create_lead', body);
                    if (made.matched) notice(tr('This person is already here, so what you wrote was added to their file.', 'هذا الشخص موجود بالفعل، فأُضيف ما كتبته إلى ملفه.'));
                    return made;
                }}
                remove={(row) => sales('delete_lead', { lead_id: row.id })}
                empty={['No leads yet. Add somebody who may buy, or let your website, inbox and automations add them.', 'لا يوجد عملاء محتملون بعد. أضف شخصًا قد يشتري، أو دع موقعك وصندوق الوارد والأتمتة تضيفهم.']}
                filters={[{ name: 'lead_status', label: ['Status', 'الحالة'], options: LEAD_STATUS }, { name: 'source', label: ['Source', 'المصدر'], options: SOURCES }]}
                columns={[
                    { key: 'name', label: ['Name', 'الاسم'], render: (r) => <>{r.name}{r.company && <span className="block text-xs font-normal text-carbon-500">{r.company}</span>}</> },
                    { key: 'lead_number', label: ['Number', 'الرقم'], render: (r) => <span dir="ltr" className="tabular-nums">{r.lead_number ? leadCode(r.lead_number) : '—'}</span> },
                    { key: 'source', label: ['Source', 'المصدر'], render: (r) => label(SOURCES, r.source) },
                    { key: 'score', label: ['Score', 'التقييم'], render: (r) => <span className="inline-flex items-center gap-2 tabular-nums">{num(r.score ?? 0)}{r.classification && <Badge tone={TONE[r.classification]}>{label(HEAT, r.classification)}</Badge>}</span> },
                    { key: 'lead_status', label: ['Status', 'الحالة'], render: (r) => <Badge tone={TONE[r.lead_status] ?? 'neutral'}>{label(LEAD_STATUS, r.lead_status)}</Badge> },
                ]}
                actions={(r) => <Button variant="ghost" size="sm" className="px-2" aria-label={`${tr('Message', 'مراسلة')} ${r.name}`} onClick={() => message(r)}><MessageCircle size={15} /></Button>}
                scene={{
                    id: 'leads', label: ['people who may buy, by how warm they are', 'العملاء المحتملون حسب درجة اهتمامهم'], eyebrow: ['Lead', 'العميل المحتمل'],
                    item: (r) => ({ ...of.contacts(r), value: `${num(r.score ?? 0)}/100`, status: label(LEAD_STATUS, r.lead_status), tone: r.classification === 'hot' ? 'warn' : 'neutral', owner: r.company ?? undefined }),
                    draw: ({ items, rows, picked, onPick }) => (
                        <Track
                            picked={picked} onPick={onPick} none={tr('Nobody here.', 'لا أحد هنا.')}
                            stops={[...HEAT.map(([key, name]) => ({ id: key, title: say(name), items: items.filter((_, i) => rows[i].classification === key) })), { id: 'none', title: tr('Not scored', 'بلا تقييم'), items: items.filter((_, i) => !rows[i].classification) }]}
                        />
                    ),
                }}
                toolbar={(reload) => (
                    <>
                        <Button variant="secondary" className="px-3" aria-label={tr('Import a CSV', 'استيراد CSV')} title={tr('Import a CSV', 'استيراد CSV')} onClick={() => dialogs.open(tr('Import leads', 'استيراد العملاء المحتملين'), <LeadImport onDone={reload} />, true)}><Upload size={16} /></Button>
                        <Button variant="secondary" aria-pressed={low} onClick={() => setLow(!low)}>{low ? tr('Lowest score first', 'الأقل تقييمًا أولًا') : tr('Highest score first', 'الأعلى تقييمًا أولًا')}</Button>
                    </>
                )}
            />
            {sources.length > 0 && (
                <Panel title={tr('Where they come from', 'من أين يأتون')}>
                    <Bars rows={sources.slice(0, 4).map((s) => ({ name: label(SOURCES, s.source), value: s.count, text: `${Math.round((s.count / summary!.leads.total) * 100)}%` }))} empty="" />
                </Panel>
            )}
        </div>
    );
}

/** Opens the inbox on this person, beside the page. */
const message = (lead: Row) => window.open(`/inbox?search=${encodeURIComponent(lead.name)}`, '_blank', 'noopener');

function Lead({ id, onBack, onChanged, offer, openDeal }: { id: string; onBack: () => void; onChanged: () => void; offer: (target: Target) => void; openDeal: (id: string) => void }) {
    const { tr, label, num, moment } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const line = useLine();
    const { data, error, reload } = useApi<Row>(`/api/sales/leads/${id}`);
    useOnScreen('lead', id, data?.lead?.name);
    const [steps, setSteps] = useState<string[]>([]);
    const [tab, setTab] = useState<'timeline' | 'notes' | 'outreach'>('timeline');
    const [note, setNote] = useState('');
    const [channel, setChannel] = useState('email');
    const [type, setType] = useState('initial');
    if (!data) return <><Back onClick={onBack} /><Loading error={error} reload={reload} /></>;
    const { lead } = data;
    const again = () => { reload(); onChanged(); };
    const converted = lead.status === 'converted';
    const score = () => run('score', () => sales('qualify_lead', { lead_id: id, force_rescore: lead.scored_at !== null })).then((r) => { if (!r) return; setSteps(r.next_steps ?? []); if (r.ai_failure) notice(aiNote(tr, r)); again(); });
    const convert = () => run('convert', () => sales('convert_lead', { lead_id: id })).then((r) => { if (!r) return; notice(tr(`${lead.name} is now a deal.`, `أصبح لدى ${lead.name} صفقة.`)); onChanged(); openDeal(r.deal_id); });
    const write = () => run('write', () => sales('generate_message', { lead_id: id, channel, type })).then((r) => { if (!r) return; if (r.ai_failure) notice(aiNote(tr, r)); again(); });
    const addNote = (e: FormEvent) => { e.preventDefault(); if (note.trim()) void run('note', () => sales('add_lead_note', { lead_id: id, content: note })).then((r) => { if (r) { setNote(''); again(); } }); };
    const editNote = (n: Row) => dialogs.form(tr('Edit the note', 'تعديل الملاحظة'), { fields: [{ name: 'content', label: ['Note', 'ملاحظة'], type: 'textarea', required: true }], initial: n, save: (body) => sales('update_lead_note', { ...body, note_id: n.id }), onDone: again });
    const row = 'flex justify-between gap-4';
    const quiet = <p className="text-body-sm text-carbon-500">{tab === 'notes' ? tr('No notes yet.', 'لا توجد ملاحظات بعد.') : tab === 'outreach' ? tr('No messages drafted yet.', 'لا توجد رسائل مكتوبة بعد.') : tr('Nothing happened yet.', 'لم يحدث شيء بعد.')}</p>;
    return (
        <>
            <Back onClick={onBack} />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <div className="min-w-0 space-y-5">
                    <Panel title={<span dir="auto">{lead.name}</span>} sub={<span dir="ltr">{lead.lead_number}</span>} action={<Button size="sm" variant="secondary" onClick={() => dialogs.form(tr('Edit', 'تعديل'), { fields: EDIT, initial: lead, keepEmpty: true, save: (body) => change(body, lead), onDone: again })}>{tr('Edit', 'تعديل')}</Button>}>
                        <dl className="space-y-3 text-body-sm">
                            <div className={row}><dt className="text-carbon-500">{tr('Status', 'الحالة')}</dt><dd><Badge tone={TONE[lead.status] ?? 'neutral'}>{label(LEAD_STATUS, lead.status)}</Badge></dd></div>
                            <div className={row}><dt className="text-carbon-500">{tr('Company', 'الشركة')}</dt><dd dir="auto" className="min-w-0 text-end [overflow-wrap:anywhere]">{lead.company ?? '—'}</dd></div>
                            <div className={row}><dt className="text-carbon-500">{tr('Email', 'البريد')}</dt><dd className="min-w-0 text-end [overflow-wrap:anywhere]">{lead.email ? <a dir="ltr" className="underline underline-offset-2" href={`mailto:${lead.email}`}>{lead.email}</a> : '—'}</dd></div>
                            <div className={row}><dt className="text-carbon-500">{tr('Phone', 'الهاتف')}</dt><dd className="min-w-0 text-end [overflow-wrap:anywhere]">{lead.phone ? <a dir="ltr" className="underline underline-offset-2" href={`tel:${lead.phone}`}>{lead.phone}</a> : '—'}</dd></div>
                            <div className={row}><dt className="text-carbon-500">{tr('Source', 'المصدر')}</dt><dd>{label(SOURCES, lead.source)}</dd></div>
                            <div className={row}><dt className="text-carbon-500">{tr('Industry', 'المجال')}</dt><dd dir="auto">{lead.industry ?? '—'}</dd></div>
                        </dl>
                        {lead.notes && <p dir="auto" className="mt-4 whitespace-pre-wrap border-t border-carbon-100 pt-4 text-body-sm text-carbon-700 [overflow-wrap:anywhere]">{lead.notes}</p>}
                        <div className="mt-4 flex flex-wrap gap-2 border-t border-carbon-100 pt-4">
                            <Button size="sm" disabled={converted} loading={busy === 'convert'} onClick={() => void convert()}><ArrowRightLeft size={14} />{converted ? tr('Converted', 'تم التحويل') : tr('Convert to a deal', 'تحويل إلى صفقة')}</Button>
                            <Button size="sm" variant="secondary" onClick={() => offer({ contact_id: id, name: lead.name, email: lead.email })}><FileText size={14} />{tr('Write a proposal', 'كتابة عرض')}</Button>
                            <Button size="sm" variant="secondary" onClick={() => message(lead)}><MessageCircle size={14} />{tr('Message', 'مراسلة')}</Button>
                        </div>
                    </Panel>
                    <Panel title={tr('Score', 'التقييم')} action={<span className="text-body font-bold tabular-nums">{num(lead.score ?? 0)}<span className="font-normal text-carbon-500"> / 100</span></span>}>
                        <div className="mb-3 flex justify-center"><Dial size={168} value={lead.scored_at ? (lead.score ?? 0) : null} label={tr('out of 100', 'من 100')} /></div>
                        {lead.classification && <Badge tone={TONE[lead.classification]}>{label(HEAT, lead.classification)}</Badge>}
                        <p dir="auto" className="mt-2 text-pretty text-body-sm text-carbon-700">{lead.scored_at ? (lead.reasoning === 'scored with fallback' ? tr('The AI did not answer, so this is a score in the middle.', 'لم يستجب الذكاء الاصطناعي، لذلك هذا تقييم متوسط.') : lead.reasoning) : tr('Not scored yet. The AI reads the source, the company and the notes.', 'لم يُقيَّم بعد. يقرأ الذكاء الاصطناعي المصدر والشركة والملاحظات.')}</p>
                        {steps.length > 0 && <ul dir="auto" className="mt-3 list-disc space-y-1 ps-5 text-body-sm text-carbon-700">{steps.map((s) => <li key={s}>{s}</li>)}</ul>}
                        <Button className="mt-4" variant="secondary" loading={busy === 'score'} onClick={() => void score()}><Sparkles size={16} />{lead.scored_at ? tr('Score again', 'إعادة التقييم') : tr('Score with AI', 'تقييم بالذكاء الاصطناعي')}</Button>
                    </Panel>
                </div>
                <section className="min-w-0 rounded-2xl border border-carbon-200 bg-card p-5">
                    <Tabs tabs={[{ key: 'timeline', label: tr('History', 'السجل') }, { key: 'notes', label: tr('Notes', 'الملاحظات'), count: data.notes.length }, { key: 'outreach', label: tr('Messages', 'الرسائل'), count: data.outreach.length }] as const} active={tab} onChange={setTab} ariaLabel={tr('About this person', 'عن هذا الشخص')} />
                    {tab === 'timeline' && (!data.activities.length ? quiet : (
                        <ol className="space-y-4">{data.activities.map((a: Row) => {
                            const { title, text } = line(a.type, a.description);
                            return <li key={a.id} className="border-s-2 border-carbon-200 ps-3"><p className="text-body-sm font-medium text-carbon-900">{title}</p>{text && <p dir="auto" className="whitespace-pre-wrap text-body-sm text-carbon-700 [overflow-wrap:anywhere]">{text}</p>}<p className="text-xs text-carbon-500">{a.user === 'System' ? tr('Automatic', 'تلقائي') : a.user} · {moment(a.at)}</p></li>;
                        })}</ol>
                    ))}
                    {tab === 'notes' && (
                        <div className="space-y-4">
                            <form onSubmit={addNote} className="flex gap-2">
                                <input dir="auto" value={note} onChange={(e) => setNote(e.target.value)} aria-label={tr('New note', 'ملاحظة جديدة')} placeholder={tr('Write a note', 'اكتب ملاحظة')} className={cn(inputClass, 'h-10')} />
                                <Button type="submit" variant="secondary" loading={busy === 'note'} disabled={!note.trim()}>{tr('Add', 'إضافة')}</Button>
                            </form>
                            {!data.notes.length ? quiet : <ul className="divide-y divide-carbon-100">{data.notes.map((n: Row) => (
                                <li key={n.id} className="flex items-start justify-between gap-3 py-3">
                                    <div className="min-w-0"><p dir="auto" className="whitespace-pre-wrap text-body-sm text-carbon-800 [overflow-wrap:anywhere]">{n.content}</p><p className="mt-0.5 text-xs text-carbon-500">{n.author === 'System' ? tr('Automatic', 'تلقائي') : n.author} · {moment(n.at)}</p></div>
                                    <div className="flex shrink-0">
                                        <Button size="sm" variant="ghost" onClick={() => editNote(n)}>{tr('Change', 'تغيير')}</Button>
                                        <Button size="sm" variant="ghost" className="px-2" aria-label={tr('Delete the note', 'حذف الملاحظة')} onClick={() => dialogs.remove(() => sales('delete_lead_note', { note_id: n.id }), n.content.slice(0, 60), again)}><Trash2 size={15} /></Button>
                                    </div>
                                </li>
                            ))}</ul>}
                        </div>
                    )}
                    {tab === 'outreach' && (
                        <div className="space-y-4">
                            <div className="flex flex-wrap gap-2">
                                <Choice name={tr('Channel', 'القناة')} options={OUTREACH_CHANNELS} value={channel} onChange={setChannel} />
                                <Choice name={tr('Kind of message', 'نوع الرسالة')} options={OUTREACH_TYPES} value={type} onChange={setType} />
                                <Button variant="secondary" loading={busy === 'write'} onClick={() => void write()}><Sparkles size={16} />{tr('Write it', 'اكتبها')}</Button>
                            </div>
                            {!data.outreach.length ? quiet : <ul className="space-y-3">{data.outreach.map((o: Row) => (
                                <li key={o.id} className="rounded-lg border border-carbon-200 p-3">
                                    <p className="text-xs text-carbon-500">{label(OUTREACH_CHANNELS, o.channel)} · {label(OUTREACH_TYPES, o.type)} · {moment(o.at)}</p>
                                    {o.subject && <p dir="auto" className="mt-1 text-body-sm font-medium text-carbon-900">{o.subject}</p>}
                                    <p dir="auto" className="mt-1 whitespace-pre-wrap text-body-sm text-carbon-700 [overflow-wrap:anywhere]">{o.body}</p>
                                    <CopyText text={o.body} />
                                </li>
                            ))}</ul>}
                        </div>
                    )}
                </section>
            </div>
        </>
    );
}

export function Choice({ name, options, value, onChange }: { name: string; options: readonly Option[]; value: string; onChange: (value: string) => void }) {
    const { say } = useWords();
    return <Select aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'h-10 w-auto')}>{options.map(([v, text]) => <option key={v} value={v}>{say(text)}</option>)}</Select>;
}

export function CopyText({ text }: { text: string }) {
    const { tr } = useWords();
    const [copied, setCopied] = useState(false);
    return <Button size="sm" variant="ghost" className="mt-1" onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? tr('Copied', 'تم النسخ') : tr('Copy', 'نسخ')}</Button>;
}
