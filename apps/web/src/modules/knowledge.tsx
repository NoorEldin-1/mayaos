'use client';

import axios from 'axios';
import { FileAudio, FileImage, FileSpreadsheet, FileText, FileType, FileVideo, Pencil, Plus, RotateCw, StickyNote, Trash2, Upload, type LucideIcon } from 'lucide-react';
import { ReactNode, useEffect, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { Badge, Empty, Field, Loading, Option, patch, post, Row, Section, useApi, useDialogs, useRun, useWords } from './kit';
import { Details, type Item as Thing, Stage, usePicked } from '@components/Scene';
import { type Group, GroupTree } from '@/scenes/groups';
import { localize } from './messages';

const ACCEPT = '.pdf,.xlsx,.xls,.xlsm,.ods,.csv,.docx,.doc,.odt,.rtf,.txt,.md,.png,.jpg,.jpeg,.webp,.gif,.mp3,.wav,.m4a,.ogg,.aac,.flac,.mp4,.mov,.webm';
const MAX_MB = 25;
const ICONS: Record<string, LucideIcon> = { pdf: FileType, excel: FileSpreadsheet, word: FileText, image: FileImage, audio: FileAudio, video: FileVideo, text: FileText };
const KINDS: readonly Option[] = [['pdf', ['PDF', 'ملف PDF']], ['excel', ['Excel', 'جدول']], ['word', ['Word', 'مستند']], ['image', ['Image', 'صورة']], ['audio', ['Audio', 'صوت']], ['video', ['Video', 'فيديو']], ['text', ['Text', 'نص']]];
const TYPES: readonly Option[] = [['article', ['Article', 'مقال']], ['guide', ['Guide', 'دليل']], ['policy', ['Policy', 'سياسة']], ['faq', ['Common question', 'سؤال شائع']]];
const NOTE: Field[] = [
    { name: 'title', label: ['Title', 'العنوان'], required: true },
    { name: 'type', label: ['Type', 'النوع'], type: 'select', options: TYPES, half: true },
    { name: 'category', label: ['Category', 'التصنيف'], half: true },
    { name: 'body', label: ['Content', 'المحتوى'], type: 'textarea', rows: 9, required: true },
];
const working = (r: Row) => r.status === 'pending' || r.status === 'parsing';

function State({ row }: { row: Row }) {
    const { tr } = useWords();
    if (working(row)) return <Badge>{tr('Reading…', 'جارٍ القراءة…')}</Badge>;
    return row.status === 'failed' ? <Badge tone="bad">{tr('Failed', 'فشل')}</Badge> : <Badge tone="good">{tr('Ready', 'جاهز')}</Badge>;
}

/** One file or note: what it is, whether the AI can use it, and what to do about it. */
function Item({ row, icon: Icon, about, onEdit, onRetry, onRemove, busy }: { row: Row; icon: LucideIcon; about: string; onEdit?: () => void; onRetry: () => void; onRemove: () => void; busy: boolean }) {
    const { tr, lang } = useWords();
    const action = 'flex size-9 items-center justify-center rounded-lg text-carbon-500 transition-colors hover:bg-carbon-100 hover:text-carbon-900 disabled:opacity-50';
    return (
        <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-carbon-100 text-carbon-600"><Icon size={17} aria-hidden /></span>
            <div className="min-w-0 flex-1">
                <p dir="auto" className="truncate text-body-sm font-medium text-carbon-900" title={row.title}>{row.title}</p>
                <p className="truncate text-xs text-carbon-500">{about}</p>
                {row.status === 'failed' && row.error && <p className="mt-0.5 text-pretty text-xs text-error">{localize(row.error, lang)}</p>}
            </div>
            <div className="ms-auto flex shrink-0 items-center gap-0.5">
                <span className="me-1.5" aria-live="polite"><State row={row} /></span>
                {row.status === 'failed' && <button type="button" className={action} disabled={busy} onClick={onRetry} aria-label={`${tr('Try again', 'إعادة المحاولة')}: ${row.title}`} title={tr('Try again', 'إعادة المحاولة')}><RotateCw size={16} /></button>}
                {onEdit && <button type="button" className={action} disabled={busy} onClick={onEdit} aria-label={`${tr('Edit', 'تعديل')}: ${row.title}`} title={tr('Edit', 'تعديل')}><Pencil size={16} /></button>}
                <button type="button" className={action} onClick={onRemove} aria-label={`${tr('Delete', 'حذف')}: ${row.title}`} title={tr('Delete', 'حذف')}><Trash2 size={16} /></button>
            </div>
        </li>
    );
}

/** What the AI knows, by its kind. */
function KnownScene({ groups, children }: { groups: Group[]; children: ReactNode }) {
    const { tr, num } = useWords();
    const all = groups.flatMap((g) => g.items);
    const [item, pick] = usePicked(all);
    return (
        <Stage
            id="knowledge" label={tr('what the AI answers from', 'ما يجيب منه الذكاء الاصطناعي')} list={children} empty={all.length ? undefined : <></>}
            scene={<GroupTree groups={groups} core={{ value: num(all.length), label: tr('sources it reads', 'مصدرًا يقرأ منه'), lit: 3 }} picked={item?.id} onPick={pick} none={tr('Nothing of this kind.', 'لا شيء من هذا النوع.')} />}
            panel={<Details item={item} eyebrow={tr('Source', 'المصدر')} />}
        />
    );
}

export function Library({ scene }: { /** Drawn above the lists, where there is room for it. */ scene?: boolean }) {
    const { tr, say, label, num, day, lang } = useWords();
    const { data, error, reload } = useApi<Row>('/api/knowledge');
    const { busy, run, notice } = useRun();
    const dialogs = useDialogs();
    const input = useRef<HTMLInputElement>(null);
    const [over, setOver] = useState(false);
    const [rounds, setRounds] = useState(0);
    const waiting = Boolean(data && [...data.files, ...data.documents].some(working));
    useEffect(() => {
        // About ten minutes, slower and slower; after that a refresh of the page shows it.
        if (!waiting || rounds >= 60) return;
        const timer = setTimeout(() => { setRounds((n) => n + 1); reload(); }, rounds < 40 ? 2000 : 25_000);
        return () => clearTimeout(timer);
    }, [waiting, rounds, reload]);
    if (!data) return <Loading error={error} reload={reload} />;
    const again = () => { setRounds(0); reload(); };

    const upload = async (files: File[]) => {
        for (const file of files) {
            if (file.size > MAX_MB * 1024 * 1024) {
                notice(tr(`“${file.name}” is larger than ${MAX_MB} MB.`, `حجم «${file.name}» أكبر من ${MAX_MB} ميجابايت.`));
                continue;
            }
            const form = new FormData();
            form.append('file', file);
            await run('upload', () => axios.post('/api/knowledge/files', form), tr('Uploaded. Reading it now.', 'تم الرفع. جارٍ قراءته الآن.'));
            again();
        }
    };
    const retry = (kind: string, id: string) => void run(id, () => post(`/api/knowledge/${kind}/${id}/retry`)).then(again);
    const add = () => dialogs.form(tr('New note', 'ملاحظة جديدة'), { fields: NOTE, save: (body) => post('/api/knowledge/documents', body), onDone: again });
    const edit = (id: string) => void run(id, () => axios.get<Row>(`/api/knowledge/documents/${id}`).then((r) => r.data)).then((note) => {
        if (note) dialogs.form(tr('Edit note', 'تعديل الملاحظة'), { fields: NOTE, initial: note, keepEmpty: true, save: (body) => patch(`/api/knowledge/documents/${id}`, body), onDone: again });
    });
    const size = (bytes: number) => (bytes >= 1_048_576 ? `${num(bytes / 1_048_576, 1)} MB` : `${num(Math.max(1, Math.round(bytes / 1024)))} KB`);
    const parts = (n: number) => tr(n === 1 ? '1 part' : `${num(n)} parts`, `الأجزاء: ${num(n)}`);
    const state = (r: Row): Pick<Thing, 'status' | 'tone'> => (working(r) ? { status: tr('Being read', 'يُقرأ الآن'), tone: 'info' } : r.status === 'failed' ? { status: tr('Not read', 'لم يُقرأ'), tone: 'bad' } : { status: tr('In use', 'مستخدم'), tone: 'good' });
    const press = (kind: 'files' | 'documents', r: Row) => (
        <>
            {r.status === 'failed' && <Button size="sm" disabled={busy === r.id} onClick={() => retry(kind, r.id)}><RotateCw size={14} />{tr('Read it again', 'قراءته مرة أخرى')}</Button>}
            <Button size="sm" variant="ghost" onClick={() => dialogs.remove(`/api/knowledge/${kind}/${r.id}`, r.title, reload)}><Trash2 size={14} />{tr('Delete it', 'حذفه')}</Button>
        </>
    );
    const why = (r: Row) => (r.status === 'failed' && r.error ? localize(r.error, lang) : undefined);
    const groups: Group[] = [
        ...KINDS.map(([kind, words]): Group => ({
            id: kind, title: say(words), icon: ICONS[kind],
            items: data.files.filter((f: Row) => f.kind === kind).map((f: Row): Thing => ({ id: f.id, title: f.title, value: size(f.size), ...state(f), note: why(f), facts: [[tr('Cut into', 'مقسّم إلى'), f.chunks ? parts(f.chunks) : null]], actions: press('files', f) })),
        })),
        { id: 'notes', title: tr('Written by you', 'كتبتها بنفسك'), icon: StickyNote, items: data.documents.map((d: Row): Thing => ({ id: d.id, title: d.title, ...state(d), note: why(d), when: day(d.updated_at), facts: [[tr('Kind', 'النوع'), label(TYPES, d.type)], [tr('Group', 'المجموعة'), d.category]], onOpen: () => edit(d.id), open: tr('Change it', 'تعديلها'), actions: press('documents', d) })) },
    ];
    const pickFiles = <Button size="sm" className="shrink-0 whitespace-nowrap" loading={busy === 'upload'} onClick={() => input.current?.click()}><Upload size={15} />{tr('Upload files', 'رفع ملفات')}</Button>;

    const lists = (
        <div className="space-y-5">
            {!data.ai_ready && <p role="status" className="rounded-xl border border-carbon-200 bg-card px-4 py-3 text-body-sm text-carbon-600">{tr('The AI is not set up on this platform yet. You can add files and notes now; press “Try again” on them once it is.', 'الذكاء الاصطناعي غير مُعد على المنصة بعد. يمكنك إضافة الملفات والملاحظات الآن، ثم الضغط على «إعادة المحاولة» بعد إعداده.')}</p>}
            <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" aria-label={tr('Choose files', 'اختيار ملفات')} onChange={(e) => { void upload([...(e.target.files ?? [])]); e.target.value = ''; }} />
            <div
                onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); if (busy !== 'upload') void upload([...e.dataTransfer.files]); }}
                className={cn('rounded-2xl', over && 'outline outline-2 outline-offset-2 outline-carbon-400')}
            >
                <Panel title={tr('Files', 'الملفات')} sub={tr(`PDF, Excel, Word, images, audio or video, up to ${MAX_MB} MB each`, `PDF وExcel وWord وصور وصوت وفيديو، بحد أقصى ${MAX_MB} ميجابايت للملف`)} action={pickFiles} bodyClassName={data.files.length ? '' : 'p-5'}>
                    {data.files.length ? (
                        <ul className="divide-y divide-carbon-100">
                            {data.files.map((f: Row) => (
                                <Item
                                    key={f.id} row={f} icon={ICONS[f.kind] ?? FileText} busy={busy === f.id}
                                    about={[label(KINDS, f.kind), size(f.size), f.chunks ? parts(f.chunks) : ''].filter(Boolean).join(' · ')}
                                    onRetry={() => retry('files', f.id)} onRemove={() => dialogs.remove(`/api/knowledge/files/${f.id}`, f.title, reload)}
                                />
                            ))}
                        </ul>
                    ) : <Empty icon={<FileText size={20} />} text={tr('No files yet. Upload price lists, policies or manuals, and the AI answers customers from them.', 'لا توجد ملفات بعد. ارفع قوائم الأسعار أو السياسات أو الأدلة ليجيب منها الذكاء الاصطناعي على العملاء.')} />}
                </Panel>
            </div>
            <Panel title={tr('Notes', 'الملاحظات')} sub={tr('Short facts you write yourself', 'معلومات قصيرة تكتبها بنفسك')} action={<Button size="sm" variant="secondary" onClick={add}><Plus size={15} />{tr('Add note', 'إضافة ملاحظة')}</Button>} bodyClassName={data.documents.length ? '' : 'p-5'}>
                {data.documents.length ? (
                    <ul className="divide-y divide-carbon-100">
                        {data.documents.map((d: Row) => (
                            <Item
                                key={d.id} row={d} icon={StickyNote} busy={busy === d.id} about={[label(TYPES, d.type), d.category, day(d.updated_at)].filter(Boolean).join(' · ')}
                                onEdit={() => edit(d.id)} onRetry={() => retry('documents', d.id)} onRemove={() => dialogs.remove(`/api/knowledge/documents/${d.id}`, d.title, reload)}
                            />
                        ))}
                    </ul>
                ) : <Empty icon={<StickyNote size={20} />} text={tr('No notes yet. Write down what customers ask about most.', 'لا توجد ملاحظات بعد. اكتب أكثر ما يسأل عنه العملاء.')} />}
            </Panel>
        </div>
    );
    return scene ? <KnownScene groups={groups}>{lists}</KnownScene> : lists;
}

export default function Knowledge() {
    return <Section module="knowledge-base" wide>{() => <Library scene />}</Section>;
}
