'use client';

/** Tasks, meetings, deadlines and events on one calendar. */
import { Select } from '@components/Controls';
import { AlarmClock, CalendarDays, ListChecks, LucideIcon, Video, X } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { CalItem, Calendar, dayAndTime, monthDays, View } from './calendar';
import { inputClass, isoToday, Loading, Option, Row, Tone, useApi, useRun, useWords, Words } from './kit';
import { EVENT_TYPE, useEventForm } from './planner';

const TYPE: Record<string, { one: Words; many: Words; icon: LucideIcon; edge: string; dot: string; rank: number }> = {
    meeting: { one: ['Meeting', 'اجتماع'], many: ['Meetings', 'الاجتماعات'], icon: Video, edge: 'border-s-pulse-600', dot: 'bg-pulse-600', rank: 0 },
    event: { one: ['Event', 'حدث'], many: ['Events', 'الأحداث'], icon: CalendarDays, edge: 'border-s-carbon-800', dot: 'bg-carbon-800', rank: 1 },
    deadline: { one: ['Deadline', 'موعد نهائي'], many: ['Deadlines', 'المواعيد النهائية'], icon: AlarmClock, edge: 'border-s-warning', dot: 'bg-warning', rank: 2 },
    task: { one: ['Task', 'مهمة'], many: ['Tasks', 'المهام'], icon: ListChecks, edge: 'border-s-carbon-400', dot: 'bg-carbon-400', rank: 3 },
};
const URGENCY: Record<string, Tone> = { urgent: 'bad', high: 'warn' };
interface Filters { types: string[]; priorities: string[]; statuses: string[]; person: string; team: string }
const NONE: Filters = { types: [], priorities: [], statuses: [], person: '', team: '' };
const turned = (list: string[], value: string): string[] => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

export function TimeCalendar({ priorities, statuses }: { priorities: readonly Option[]; statuses: readonly Option[] }) {
    const { tr, say, label } = useWords();
    const { run } = useRun();
    const [day, setDay] = useState(() => isoToday());
    const [view, setView] = useState<View>('month');
    const [f, setF] = useState<Filters>(NONE);
    const shown = monthDays(day);
    const next = new Date(Date.parse(`${shown[41]}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const { data, error, reload } = useApi<Row>(`/api/time/calendar?from=${shown[0]}&to=${next}`);
    const zone = data?.timezone ?? 'UTC';
    const event = useEventForm(zone, reload);
    if (!data) return <Loading error={error} reload={reload} />;

    const rows: Row[] = data.items;
    const kept = rows.filter((r) => (!f.types.length || f.types.includes(r.type)) && (!f.priorities.length || f.priorities.includes(r.priority)) && (!f.statuses.length || f.statuses.includes(r.status)) && (!f.person || r.person_id === f.person) && (!f.team || r.team === f.team));
    const itemsOf = (r: Row): CalItem[] => {
        const type = TYPE[r.type];
        const [first, time] = r.type === 'deadline' ? [r.at.slice(0, 10), null] : dayAndTime(r.at, zone);
        const [last, end] = r.end ? dayAndTime(r.end, zone) : [first, null];
        const item = {
            id: r.id, title: r.title ?? tr('No title', 'بلا عنوان'), kind: r.kind && r.kind !== 'other' ? label(EVENT_TYPE, r.kind) : say(type.one), icon: type.icon, edge: type.edge, rank: type.rank, place: r.location, day: first,
            time: r.all_day ? null : time, end: r.all_day || last !== first ? null : end,
            badges: [
                ...(r.priority ? [{ text: label(priorities, r.priority), tone: URGENCY[r.priority] }] : []), ...(r.status ? [{ text: label(statuses, r.status), tone: r.status === 'done' ? ('good' as Tone) : undefined }] : []),
                ...(r.person ? [{ text: r.person }] : []), ...(r.team ? [{ text: r.team }] : []), ...(r.conflict ? [{ text: tr('Overlaps', 'متداخل'), tone: 'bad' as Tone }] : []),
            ],
            ...(r.type === 'event' ? { onOpen: () => void run('open', () => event.open(r.id.slice(2), r.at)) } : {}),
        };
        // A holiday of three days is on each of them.
        if (!r.all_day || !r.end) return [item];
        return shown.filter((d) => d >= first && (d < last || d === first)).map((d) => ({ ...item, id: `${r.id}/${d}`, day: d }));
    };
    const people = [...new Map(rows.filter((r) => r.person_id).map((r) => [r.person_id, r.person])).entries()];
    const teams = [...new Set(rows.flatMap((r) => r.team ?? []))] as string[];
    const chip = (on: boolean, text: string, flip: () => void, dot?: string) => (
        <button key={text} type="button" aria-pressed={on} onClick={flip} className={cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium', on ? 'border-carbon-900 bg-carbon-900 text-carbon-0' : 'border-carbon-200 bg-card text-carbon-600 hover:border-carbon-400')}>{dot && <span className={cn('size-2 rounded-full', dot)} aria-hidden />}{text}</button>
    );
    const group = 'flex flex-wrap items-center gap-1.5';
    const active = f.types.length + f.priorities.length + f.statuses.length > 0 || f.person !== '' || f.team !== '';
    const select = cn(inputClass, 'h-8 w-auto max-w-40 py-0 text-xs');
    const filters = (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
            <div role="group" aria-label={tr('Kind', 'النوع')} className={group}>{Object.entries(TYPE).map(([k, t]) => chip(f.types.includes(k), say(t.many), () => setF({ ...f, types: turned(f.types, k) }), t.dot))}</div>
            <div role="group" aria-label={tr('Priority', 'الأولوية')} className={group}>{['urgent', 'high', 'normal', 'low'].map((p) => chip(f.priorities.includes(p), label(priorities, p), () => setF({ ...f, priorities: turned(f.priorities, p) })))}</div>
            <div role="group" aria-label={tr('Status', 'الحالة')} className={group}>{['todo', 'doing', 'done'].map((s) => chip(f.statuses.includes(s), label(statuses, s), () => setF({ ...f, statuses: turned(f.statuses, s) })))}</div>
            <div className={group}>
                <Select aria-label={tr('Person', 'الشخص')} value={f.person} onChange={(e) => setF({ ...f, person: e.target.value })} className={select}><option value="">{tr('Anyone', 'أي شخص')}</option>{people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
                {teams.length > 0 && <Select aria-label={tr('Team', 'الفريق')} value={f.team} onChange={(e) => setF({ ...f, team: e.target.value })} className={select}><option value="">{tr('All teams', 'كل الفرق')}</option>{teams.map((t) => <option key={t} value={t}>{t}</option>)}</Select>}
                {active && <Button size="sm" variant="ghost" onClick={() => setF(NONE)}><X size={14} />{tr('Clear', 'مسح')}</Button>}
            </div>
        </div>
    );
    return <Calendar items={kept.flatMap(itemsOf)} total={rows.flatMap(itemsOf).length} today={dayAndTime(new Date().toISOString(), zone)[0]} day={day} onDay={setDay} view={view} onView={setView} filters={filters} />;
}
