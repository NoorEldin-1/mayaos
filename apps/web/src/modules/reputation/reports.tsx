'use client';

import { FileText } from 'lucide-react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Badge, Loading, Option, Row, useApi, useDialogs, useIsManager, useRun, useWords } from '../kit';
import { reputation, SOURCES } from './parts';

const TYPES: readonly Option[] = [['executive', ['For the management', 'للإدارة']], ['daily', ['Daily', 'يومي']], ['weekly', ['Weekly', 'أسبوعي']], ['monthly', ['Monthly', 'شهري']], ['crisis', ['Crisis', 'أزمة']]];

/** Written reports, replies that only have to be posted, and how the team is doing. */
export default function Reports({ open }: { open: (id: string) => void }) {
    const { tr, num, label, day, lang } = useWords();
    const manager = useIsManager();
    const dialogs = useDialogs();
    const { notice } = useRun();
    const { data, error, reload } = useApi<Row>(`/api/reputation/desk?language=${lang}`);
    if (!data) return <Loading error={error} reload={reload} />;
    const write = () =>
        dialogs.form(tr('Write a report', 'كتابة تقرير'), {
            fields: [{ name: 'report_type', label: ['Kind', 'النوع'], type: 'select', options: TYPES, hint: ['It covers the last 30 days. Everybody in the workspace can read it.', 'يغطي آخر 30 يومًا، ويستطيع كل من في مساحة العمل قراءته.'] }],
            submit: tr('Write', 'اكتب'), save: (body) => reputation('generate_report', { ...body, language: lang }),
            onDone: (r: Row) => { notice(r.ai_failure ? tr('The AI did not answer. Try again in a minute.', 'لم يرد الذكاء الاصطناعي. حاول مرة أخرى بعد دقيقة.') : tr('The report is ready.', 'التقرير جاهز.'), !r.ai_failure); reload(); },
        });
    const parts: [string, string][] = [['highlights', tr('Highlights', 'أبرز النقاط')], ['risks', tr('Risks', 'المخاطر')], ['recommendations', tr('Recommendations', 'التوصيات')]];
    return (
        <div className="space-y-5">
            <Panel title={tr('Reports', 'التقارير')} action={manager && <Button size="sm" onClick={write}><FileText size={15} />{tr('Write a report', 'كتابة تقرير')}</Button>}>
                {!data.reports.length ? <p className="text-body-sm text-carbon-500">{tr('No reports yet.', 'لا توجد تقارير بعد.')}</p> : (
                    <div className="divide-y divide-carbon-100">
                        {data.reports.map((r: Row, i: number) => (
                            <details key={r.id} open={i === 0} className="py-3 first:pt-0 last:pb-0">
                                <summary className="cursor-pointer text-body-sm font-medium">{label(TYPES, r.report_type)} <span className="font-normal text-carbon-500">· {day(r.period_start)} – {day(r.period_end)}</span></summary>
                                <div className="mt-3 space-y-4 text-body-sm">
                                    {r.summary && <p dir="auto" className="text-pretty leading-6 text-carbon-700">{r.summary}</p>}
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">{parts.filter(([key]) => r.content[key]?.length).map(([key, title]) => <div key={key} className="min-w-0"><h3 className="text-xs font-semibold text-carbon-600">{title}</h3><ul className="mt-1.5 list-disc space-y-1 ps-5 text-carbon-700">{r.content[key].map((x: string, n: number) => <li key={n} dir="auto">{x}</li>)}</ul></div>)}</div>
                                </div>
                            </details>
                        ))}
                    </div>
                )}
            </Panel>
            <Panel title={tr('Replies ready to post', 'ردود جاهزة للنشر')} sub={tr('Written, and not marked as answered yet', 'مكتوبة ولم تُعلَّم كمُجابة بعد')}>
                {!data.ready.length ? <p className="text-body-sm text-carbon-500">{tr('None. Open a review and ask for a reply.', 'لا يوجد. افتح تقييمًا واطلب ردًا.')}</p> : (
                    <ul className="divide-y divide-carbon-100">
                        {data.ready.map((m: Row) => (
                            <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                                <div className="min-w-0 flex-1 basis-56 text-body-sm"><p className="text-xs text-carbon-500"><span dir="auto">{m.author || tr('Someone', 'مجهول')}</span> · {label(SOURCES, m.source)}</p><p dir="auto" className="mt-1 line-clamp-1 text-carbon-600">{m.content}</p><p dir="auto" className="mt-1 line-clamp-2">{m.reply}</p></div>
                                <Button size="sm" variant="secondary" onClick={() => open(m.id)}>{tr('Open', 'فتح')}</Button>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
            {data.employees && <Panel title={tr('The team', 'الفريق')} sub={tr('Attendance of planned shifts in the last 30 days, and open tasks. Only admins see this.', 'الحضور في الورديات المخططة خلال آخر 30 يومًا، والمهام المفتوحة. يراها المديرون فقط.')}>
                {!data.employees.length ? <p className="text-body-sm text-carbon-500">{tr('No employees yet.', 'لا يوجد موظفون بعد.')}</p> : (
                    <ul className="divide-y divide-carbon-100 text-body-sm">
                        {data.employees.map((e: Row) => <li key={e.employee_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5"><span className="min-w-0"><b dir="auto" className="font-medium">{e.employee}</b>{e.department && <span dir="auto" className="text-carbon-500"> · {e.department}</span>}</span><span className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-carbon-600"><span>{tr('Attendance', 'الحضور')}: {e.attendance_rate === null ? '—' : `${num(e.attendance_rate)}%`}</span><span>{tr('Open tasks', 'مهام مفتوحة')}: {num(e.open_tasks)}</span>{e.overdue > 0 && <Badge tone="warn">{tr(`${num(e.overdue)} late`, `${num(e.overdue)} متأخرة`)}</Badge>}</span></li>)}
                    </ul>
                )}
            </Panel>}
        </div>
    );
}
