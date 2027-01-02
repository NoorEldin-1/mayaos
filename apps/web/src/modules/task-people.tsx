'use client';

/** Giving work to people of the team, with or without a login, and writing to them about it. */
import { Check } from '@components/Controls';
import { Mail, UserRoundPlus, UsersRound } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { team } from './employees';
import { cn } from '@/lib/utils';
import { inputClass, Option, Row, useDialogs, useRun, useWords } from './kit';

function Pick({ staff, value, onChange }: { staff: Row[]; value: string[] | ''; onChange: (ids: string[]) => void }) {
    const { tr } = useWords();
    const [q, setQ] = useState('');
    const ids = value || [];
    const words = q.trim().toLowerCase();
    return (
        <div>
            {staff.length > 8 && <input type="search" dir="auto" value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr('Find a person', 'ابحث عن شخص')} placeholder={tr('Find a person', 'ابحث عن شخص')} className={cn(inputClass, 'mb-2 h-10')} />}
            <ul className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-carbon-200 p-2">
                {staff.filter((e) => !words || [e.name, e.department].some((t) => t?.toLowerCase().includes(words))).map((e) => (
                    <li key={e.employee_id}><label className="flex min-h-10 items-center gap-2 rounded px-2 text-body-sm hover:bg-carbon-50"><Check type="checkbox" checked={ids.includes(e.employee_id)} onChange={(x) => onChange(x.target.checked ? [...ids, e.employee_id] : ids.filter((i) => i !== e.employee_id))} /><span dir="auto" className="min-w-0 truncate">{e.name}</span>{e.department && <span dir="auto" className="truncate text-xs text-carbon-500">{e.department}</span>}</label></li>
                ))}
            </ul>
        </div>
    );
}

export function GiveToSeveral({ staff, priorities, onDone }: { staff: Row[]; priorities: readonly Option[]; onDone: () => void }) {
    const { tr } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    if (!staff.length) return null;
    const open = () =>
        dialogs.form(tr('Give a task to several people', 'إسناد مهمة لعدة أشخاص'), {
            fields: [
                { name: 'task_title', label: ['Task', 'المهمة'], required: true }, { name: 'task_due_date', label: ['Due', 'الموعد النهائي'], type: 'moment', half: true }, { name: 'task_priority', label: ['Priority', 'الأولوية'], type: 'select', options: priorities, half: true },
                { name: 'assignee_ids', label: ['People', 'الأشخاص'], type: 'custom', hint: ['Each of them gets their own copy.', 'يحصل كل شخص على نسخته من المهمة.'], render: (v, set) => <Pick staff={staff} value={v} onChange={set} /> },
                { name: 'task_description', label: ['Notes', 'ملاحظات'], type: 'textarea', rows: 3 },
            ],
            submit: tr('Give', 'إسناد'), save: (body) => team('add_hr_task', body), onDone: (r: Row) => { notice(tr(`Given to ${r.task_ids?.length ?? 1}.`, `أُسندت إلى ${r.task_ids?.length ?? 1}.`)); onDone(); },
        });
    return <Button variant="secondary" onClick={open}><UsersRound size={16} />{tr('Give to several', 'إسناد لعدة أشخاص')}</Button>;
}

export function TaskPeople({ task, staff, reload }: { task: Row; staff: Row[]; reload: () => void }) {
    const { tr, lang } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const now = staff.find((e) => e.employee_id === task.employee_id)?.employee_id ?? '';
    const give = () =>
        dialogs.form(tr('Who does it', 'من ينفذها'), {
            fields: [{ name: 'assignee_id', label: ['Employee', 'الموظف'], type: 'select', options: [['', ['Nobody', 'لا أحد']], ...staff.map((e) => [e.employee_id, [e.name, e.name]] as Option)] }], initial: { assignee_id: now }, keepEmpty: true,
            save: (body) => team('update_task_assignment', { task_id: task.id, ...body }), onDone: reload,
        });
    // The words are ready at once; a person reads them before they go out.
    const write = () => void run('draft', () => team('draft_task_email', { task_id: task.id, language: lang })).then((draft) => {
        if (!draft) return;
        // One opening of this window sends one email, however often the button is pressed.
        const idempotency_key = crypto.randomUUID();
        dialogs.form(tr('Email about this task', 'رسالة بشأن المهمة'), {
            fields: [{ name: 'recipient', label: ['To', 'إلى'], type: 'email', required: true }, { name: 'subject', label: ['Subject', 'الموضوع'], required: true }, { name: 'body', label: ['Message', 'الرسالة'], type: 'textarea', rows: 12, required: true }],
            initial: { recipient: draft.assignee_email, subject: draft.subject, body: draft.body }, submit: tr('Send', 'إرسال'),
            save: (body) => team('send_task_email', { ...body, idempotency_key }),
            onDone: (r: Row) => notice(r.status === 'sent' ? tr('Email sent.', 'أُرسلت الرسالة.') : tr('The email was not sent. Connect a mailbox in Integrations first.', 'لم تُرسل الرسالة. اربط بريدًا من التكاملات أولًا.'), r.status === 'sent'),
        });
    });
    return (
        <>
            {staff.length > 0 && <Button size="sm" variant="ghost" className="px-2" aria-label={`${tr('Give to an employee', 'إسناد إلى موظف')}: ${task.title}`} title={tr('Give to an employee', 'إسناد إلى موظف')} onClick={give}><UserRoundPlus size={15} /></Button>}
            <Button size="sm" variant="ghost" className="px-2" loading={busy === 'draft'} aria-label={`${tr('Email about', 'رسالة بشأن')} ${task.title}`} title={tr('Email about this task', 'رسالة بشأن المهمة')} onClick={write}><Mail size={15} /></Button>
        </>
    );
}
