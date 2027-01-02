'use client';

/** The life of a contract after it is written: signing, dates, earlier texts, renewal; and templates to start from. */
import { Check } from '@components/Controls';
import { FileSignature, History, Plus, RotateCw } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Field, isoToday, Loading, Option, patch, post, Records, Row, ShareLink, useApi, useDialogs, useRun, useWords } from './kit';

/** Lines that were taken out and put in, from one text to another. */
export function compare(from: string, to: string): { kind: 'same' | 'out' | 'in'; text: string }[] {
    let a = from.split('\n');
    let b = to.split('\n');
    const head: string[] = [];
    while (a.length && b.length && a[0] === b[0]) { head.push(a[0]); a = a.slice(1); b = b.slice(1); }
    const tail: string[] = [];
    while (a.length && b.length && a[a.length - 1] === b[b.length - 1]) { tail.unshift(a[a.length - 1]); a = a.slice(0, -1); b = b.slice(0, -1); }
    const same = (rows: string[]) => rows.map((text) => ({ kind: 'same' as const, text }));
    // Two long texts with nothing in common are shown one after the other.
    if (a.length * b.length > 1_000_000) return [...same(head), ...a.map((text) => ({ kind: 'out' as const, text })), ...b.map((text) => ({ kind: 'in' as const, text })), ...same(tail)];
    const longest = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) longest[i][j] = a[i] === b[j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
    const middle: { kind: 'same' | 'out' | 'in'; text: string }[] = [];
    let [i, j] = [0, 0];
    while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j]) { middle.push({ kind: 'same', text: a[i++] }); j++; } else if (i < a.length && (j >= b.length || longest[i + 1][j] >= longest[i][j + 1])) middle.push({ kind: 'out', text: a[i++] });
        else middle.push({ kind: 'in', text: b[j++] });
    }
    return [...same(head), ...middle, ...same(tail)];
}

function Changes({ from, to }: { from: string; to: string }) {
    const { tr } = useWords();
    return <div dir="auto" className="max-h-[50dvh] space-y-0.5 overflow-y-auto rounded-xl border border-carbon-200 p-3 text-body-sm leading-6">{compare(from, to).map((l, i) => (l.kind === 'same' ? <p key={i} className="whitespace-pre-wrap text-carbon-500 [overflow-wrap:anywhere]">{l.text || '\u00a0'}</p> : <p key={i} className={cn('whitespace-pre-wrap rounded px-1 [overflow-wrap:anywhere]', l.kind === 'in' ? 'bg-success-bg' : 'bg-error-bg line-through')}><span className="sr-only">{l.kind === 'in' ? tr('Added:', 'أُضيف:') : tr('Removed:', 'حُذف:')} </span>{l.text || '\u00a0'}</p>))}</div>;
}

export function ContractLife({ document: d, onChange, onOpen }: { document: Row; onChange: () => void; onOpen: (id: string) => void }) {
    const { tr, day, moment, num } = useWords();
    // A new address each time the text is saved, so that the text before it appears at once.
    const { data, error, reload } = useApi<Row>(`/api/legal/documents/${d.id}/more?at=${encodeURIComponent(d.updated_at)}`);
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const changed = () => { onChange(); reload(); };
    const act = (name: string) => void run(name, () => post(`/api/legal/documents/${d.id}/${name}`)).then(changed);
    const obligation = (row?: Row) => dialogs.form(tr('A date to keep', 'موعد التزام'), {
        fields: [{ name: 'title', label: ['What must be done', 'ما المطلوب'], required: true }, { name: 'due_on', label: ['By', 'قبل'], type: 'date', required: true, hint: ['Admins are told 7 days before.', 'يصل تنبيه للمديرين قبلها بـ7 أيام.'] }],
        initial: row ?? { due_on: isoToday(30) }, save: (body) => (row ? patch(`/api/records/obligations/${row.id}`, body) : post('/api/records/obligations', { ...body, document_id: d.id })), onDone: reload,
    });
    const history = (v: Row) => dialogs.open(tr(`Text ${v.number} and the text now`, `النص ${v.number} والنص الحالي`), (
        <div className="space-y-4"><Changes from={v.content} to={d.content} />{!d.slug && <div className="flex justify-end"><Button variant="secondary" loading={busy === v.id} onClick={() => void run(v.id, () => patch(`/api/records/documents/${d.id}`, { content: v.content }), tr('The earlier text is back.', 'عاد النص السابق.')).then((r) => { if (r) { dialogs.close(); changed(); } })}>{tr('Bring this text back', 'استرجاع هذا النص')}</Button></div>}</div>
    ));
    return (
        <>
            <Panel title={tr('Signing', 'التوقيع')} action={d.signed_at ? <Badge tone="good">{tr('Signed', 'موقّع')}</Badge> : d.slug ? <Badge tone="info">{tr('Waiting', 'بانتظار التوقيع')}</Badge> : undefined}>
                <div className="space-y-3 text-body-sm">
                    {d.signed_at ? (
                        <><p><b dir="auto">{d.signed_by}</b> · {moment(d.signed_at)}</p><p className="text-xs text-carbon-500">{tr('Mark of the signed text', 'بصمة النص الموقّع')}<br /><span dir="ltr" className="font-mono [overflow-wrap:anywhere]">{d.signed_hash}</span></p><ShareLink path={`/contract/${d.slug}`} /></>
                    ) : d.slug ? (
                        <><ShareLink path={`/contract/${d.slug}`} /><p className="text-carbon-500">{d.viewed_at ? tr(`Opened on ${moment(d.viewed_at)}`, `فُتح في ${moment(d.viewed_at)}`) : tr('Not opened yet.', 'لم يُفتح بعد.')}</p><Button size="sm" variant="ghost" loading={busy === 'withdraw'} onClick={() => act('withdraw')}>{tr('Take it back to change it', 'سحبه لتعديله')}</Button></>
                    ) : (
                        <><p className="text-carbon-600">{tr('The other party reads the text on a page and accepts it by writing their name. The text is locked from then on. This records consent; ask a lawyer whether your case needs a certified signature.', 'يقرأ الطرف الآخر النص في صفحة ويوافق عليه بكتابة اسمه، ويُقفل النص من لحظتها. هذا إثبات للموافقة، فاسأل محاميًا إن كانت حالتك تحتاج توقيعًا موثقًا.')}</p><Button size="sm" loading={busy === 'send'} onClick={() => act('send')}><FileSignature size={15} />{tr('Make a signing link', 'إنشاء رابط توقيع')}</Button></>
                    )}
                </div>
            </Panel>
            <Panel title={tr('Dates to keep', 'مواعيد الالتزامات')} action={<Button size="sm" variant="secondary" onClick={() => obligation()}><Plus size={14} />{tr('Add a date', 'إضافة موعد')}</Button>}>
                {!data ? <Loading error={error} reload={reload} /> : !data.obligations.length ? <p className="text-body-sm text-carbon-500">{tr('Payments, deliveries and notices of this document.', 'دفعات هذا المستند وتسليماته وإخطاراته.')}</p> : (
                    <ul className="space-y-2.5 text-body-sm">{data.obligations.map((o: Row) => <Obligation key={o.id} row={o} onChange={reload} onEdit={() => obligation(o)} />)}</ul>
                )}
            </Panel>
            <Panel title={tr('Earlier texts', 'النصوص السابقة')} action={(d.status !== 'draft' || d.signed_at) && <Button size="sm" variant="secondary" onClick={() => dialogs.form(tr('Renew this document', 'تجديد هذا المستند'), { fields: [{ name: 'ends_on', label: ['The new one ends on', 'ينتهي الجديد في'], type: 'date', required: true }], initial: { ends_on: d.ends_on ? new Date(Date.parse(d.ends_on) + 365 * 86_400_000).toISOString().slice(0, 10) : isoToday(365) }, save: (body) => post(`/api/legal/documents/${d.id}/renew`, body), onDone: (r: Row) => onOpen(r.id) })}><RotateCw size={14} />{tr('Renew', 'تجديد')}</Button>}>
                {!data?.versions.length ? <p className="text-body-sm text-carbon-500">{tr('Every saved change keeps the text before it here.', 'كل تعديل محفوظ يبقي النص السابق هنا.')}</p> : (
                    <ul className="divide-y divide-carbon-100 text-body-sm">{data.versions.map((v: Row) => <li key={v.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0"><b>{num(v.number)}</b> <span className="text-xs text-carbon-500">{moment(v.created_at)} · <span dir="auto">{v.user_name ?? '—'}</span></span></span><Button size="sm" variant="ghost" aria-label={`${tr('Compare with text', 'مقارنة مع النص')} ${v.number}`} onClick={() => history(v)}><History size={14} />{tr('Compare', 'مقارنة')}</Button></li>)}</ul>
                )}
                {d.renews_id && <Button size="sm" variant="ghost" className="mt-3" onClick={() => onOpen(d.renews_id)}>{tr('Open the document before this one', 'فتح المستند السابق')}</Button>}
                {d.starts_on && <p className="mt-3 text-xs text-carbon-500">{day(d.starts_on)} – {day(d.ends_on)}</p>}
            </Panel>
        </>
    );
}

function Obligation({ row, title, onChange, onEdit }: { row: Row; title?: string; onChange: () => void; onEdit?: () => void }) {
    const { tr, day } = useWords();
    const { busy, run } = useRun();
    const late = !row.done && row.due_on.slice(0, 10) < isoToday();
    return (
        <li className="flex items-start gap-3">
            <Check type="checkbox" checked={row.done} disabled={busy === row.id} aria-label={`${tr('Done:', 'تم:')} ${row.title}`} onChange={(e) => void run(row.id, () => patch(`/api/records/obligations/${row.id}`, { done: e.target.checked })).then(onChange)} className="mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1">{onEdit ? <button type="button" dir="auto" onClick={onEdit} className={cn('rounded text-start [overflow-wrap:anywhere] hover:underline', row.done && 'text-carbon-500 line-through')}>{row.title}</button> : <span dir="auto" className={cn('[overflow-wrap:anywhere]', row.done && 'text-carbon-500 line-through')}>{row.title}</span>}<span className={cn('block text-xs text-carbon-500', late && 'font-semibold text-error')}>{day(row.due_on)}{title && <> · <bdi>{title}</bdi></>}</span></span>
        </li>
    );
}

export function Dates({ onOpen }: { onOpen: (id: string) => void }) {
    const { tr } = useWords();
    const { data, error, reload } = useApi<Row>('/api/records/obligations?all=1');
    const { data: documents } = useApi<Row>('/api/records/documents?all=1');
    if (!data || !documents) return <Loading error={error} reload={reload} />;
    const title = (id: string) => documents.data.find((d: Row) => d.id === id)?.title;
    const open = data.data.filter((o: Row) => !o.done);
    const ends = documents.data.filter((d: Row) => d.status === 'active' && d.ends_on && d.ends_on.slice(0, 10) >= isoToday()).sort((a: Row, b: Row) => a.ends_on.localeCompare(b.ends_on)).slice(0, 20);
    return (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <Panel title={tr('What must be done', 'التزامات قادمة')}>{open.length ? <ul className="space-y-3 text-body-sm">{open.map((o: Row) => <Obligation key={o.id} row={o} title={title(o.document_id)} onChange={reload} />)}</ul> : <p className="text-body-sm text-carbon-500">{tr('Nothing is waiting. Add dates inside a document.', 'لا يوجد ما ينتظر. أضف المواعيد من داخل المستند.')}</p>}</Panel>
            <Panel title={tr('Documents that end', 'مستندات لها نهاية')}>{ends.length ? <EndList rows={ends} onOpen={onOpen} /> : <p className="text-body-sm text-carbon-500">{tr('No active document has an end date.', 'لا يوجد مستند سارٍ له تاريخ نهاية.')}</p>}</Panel>
        </div>
    );
}
function EndList({ rows, onOpen }: { rows: Row[]; onOpen: (id: string) => void }) {
    const { day } = useWords();
    return <ul className="divide-y divide-carbon-100 text-body-sm">{rows.map((d) => <li key={d.id} className="flex justify-between gap-3 py-2"><button type="button" dir="auto" onClick={() => onOpen(d.id)} className="min-w-0 rounded text-start underline-offset-2 [overflow-wrap:anywhere] hover:underline">{d.title}</button><span className="shrink-0 text-carbon-500">{day(d.ends_on)}</span></li>)}</ul>;
}

const READY: Record<'ar' | 'en', { title: string; kind: string; content: string }[]> = {
    en: [
        { title: 'Confidentiality agreement', kind: 'nda', content: 'Confidentiality agreement\n\n1. Parties: {{our company}} and {{other party}}.\n2. Purpose: the parties share information about {{subject}}.\n3. Each party keeps what it receives secret, uses it only for this purpose, and shows it only to people who need it.\n4. This does not cover information that is public, or that the receiver already had.\n5. This agreement lasts {{duration}} from {{start date}}.\n6. When asked, each party returns or destroys what it received.\n7. Governing law: {{country}}.' },
        { title: 'Service agreement', kind: 'service', content: 'Service agreement\n\n1. Parties: {{our company}} (the provider) and {{other party}} (the customer).\n2. Services: {{services}}.\n3. Price: {{price}}, paid {{payment terms}}.\n4. Duration: from {{start date}} to {{end date}}.\n5. The customer gives the provider what is needed for the work in time.\n6. Either party may end this agreement with {{notice period}} written notice.\n7. Both parties keep each other’s information secret.\n8. Governing law: {{country}}.' },
        { title: 'Employment contract', kind: 'employment', content: 'Employment contract\n\n1. Employer: {{our company}}. Employee: {{employee}}.\n2. Job: {{job title}}, starting on {{start date}}.\n3. Trial period: {{trial period}}.\n4. Working hours: {{working hours}}.\n5. Monthly salary: {{salary}}.\n6. Annual leave: {{leave days}} days.\n7. Notice to end the contract: {{notice period}}.\n8. Governing law: {{country}}.' },
    ],
    ar: [
        { title: 'اتفاقية سرية', kind: 'nda', content: 'اتفاقية سرية\n\n1. الأطراف: {{اسم شركتنا}} و{{الطرف الآخر}}.\n2. الغرض: تبادل معلومات بخصوص {{الموضوع}}.\n3. يحافظ كل طرف على سرية ما يصله، ولا يستخدمه إلا لهذا الغرض، ولا يطلع عليه إلا من يحتاج إليه.\n4. لا يشمل ذلك المعلومات المعلنة، أو التي كانت لدى المتلقي من قبل.\n5. مدة الاتفاقية {{المدة}} من تاريخ {{تاريخ البدء}}.\n6. يعيد كل طرف ما وصله أو يتلفه عند الطلب.\n7. القانون الحاكم: {{الدولة}}.' },
        { title: 'اتفاقية خدمات', kind: 'service', content: 'اتفاقية خدمات\n\n1. الأطراف: {{اسم شركتنا}} (مقدم الخدمة) و{{الطرف الآخر}} (العميل).\n2. الخدمات: {{الخدمات}}.\n3. السعر: {{السعر}}، ويُدفع {{طريقة الدفع}}.\n4. المدة: من {{تاريخ البدء}} إلى {{تاريخ النهاية}}.\n5. يوفر العميل ما يلزم للعمل في وقته.\n6. لأي طرف إنهاء الاتفاقية بإخطار كتابي مدته {{مدة الإخطار}}.\n7. يحافظ الطرفان على سرية معلومات بعضهما.\n8. القانون الحاكم: {{الدولة}}.' },
        { title: 'عقد عمل', kind: 'employment', content: 'عقد عمل\n\n1. صاحب العمل: {{اسم شركتنا}}. الموظف: {{اسم الموظف}}.\n2. الوظيفة: {{المسمى الوظيفي}}، وتبدأ في {{تاريخ البدء}}.\n3. فترة الاختبار: {{فترة الاختبار}}.\n4. ساعات العمل: {{ساعات العمل}}.\n5. الراتب الشهري: {{الراتب}}.\n6. الإجازة السنوية: {{أيام الإجازة}} يومًا.\n7. مدة الإخطار لإنهاء العقد: {{مدة الإخطار}}.\n8. القانون الحاكم: {{الدولة}}.' },
    ],
};
const blanks = (text: string): string[] => [...new Set([...text.matchAll(/\{\{\s*([^}\n]{1,100}?)\s*\}\}/g)].map((m) => m[1]))];

export function Templates({ kinds, onOpen }: { kinds: readonly Option[]; onOpen: (id: string) => void }) {
    const { tr, label, lang, num } = useWords();
    const { busy, run } = useRun();
    const dialogs = useDialogs();
    const [turn, setTurn] = useState(0);
    const use = (t: Row) => {
        const names = blanks(t.content);
        const fields: Field[] = [{ name: 'title', label: ['Title', 'العنوان'], required: true }, { name: 'party', label: ['Other party', 'الطرف الآخر'] }, ...names.map((n, i): Field => ({ name: `blank${i}`, label: [n, n], hint: i ? undefined : ['What you leave empty stays marked in the text.', 'ما تتركه فارغًا يبقى محددًا داخل النص.'] }))];
        dialogs.form(t.title, {
            fields, initial: { title: t.title }, submit: tr('Make the document', 'إنشاء المستند'),
            save: (body) => post('/api/records/documents', { title: body.title, party: body.party, kind: t.kind, content: t.content.replace(/\{\{\s*([^}\n]{1,100}?)\s*\}\}/g, (all: string, n: string) => (body[`blank${names.indexOf(n)}`] as string) || all) }),
            onDone: (r: Row) => onOpen(r.id),
        });
    };
    return (
        <Records
            key={turn} resource="templates" add={['Add a template', 'إضافة نموذج']}
            toolbar={() => <Button variant="secondary" loading={busy === 'ready'} onClick={() => void run('ready', async () => { for (const t of READY[lang === 'ar' ? 'ar' : 'en']) await post('/api/records/templates', t); }).then(() => setTurn((n) => n + 1))}>{tr('Add three ready ones', 'إضافة ثلاثة نماذج جاهزة')}</Button>}
            empty={['No templates yet. Write {{customer}} or {{price}} where something changes each time, and you are asked for it when you use the template.', 'لا توجد نماذج بعد. اكتب {{العميل}} أو {{السعر}} مكان ما يتغير كل مرة، وسنسألك عنه عند استخدام النموذج.']}
            fields={[{ name: 'title', label: ['Title', 'العنوان'], required: true, half: true }, { name: 'kind', label: ['Type', 'النوع'], type: 'select', options: kinds, half: true }, { name: 'content', label: ['Text', 'النص'], type: 'textarea', rows: 14, required: true, hint: ['Put what changes between {{ and }}.', 'ضع ما يتغير بين {{ و }}.'] }]}
            columns={[{ key: 'title', label: ['Template', 'النموذج'] }, { key: 'kind', label: ['Type', 'النوع'], render: (r) => label(kinds, r.kind) }, { key: 'blanks', label: ['To fill in', 'خانات للتعبئة'], end: true, render: (r) => num(blanks(r.content).length) }]}
            actions={(r) => <Button size="sm" onClick={() => use(r)}>{tr('Use', 'استخدام')}</Button>}
        />
    );
}
