'use client';

/** Tickets on the line of the time that is left: what is late lies before now. */
import { type Item, Ribbon } from '@components/Scene';
import { Row, useWords } from '@/modules/kit';
import { PRIORITY } from '@/modules/shared';

const HOUR = 3_600_000;
const ENDED = ['solved', 'ai_solved', 'closed'];

export function TicketRibbon({ items, rows, picked, onPick }: { items: Item[]; rows: Row[]; picked?: string; onPick: (item: { id: string }) => void }) {
    const { tr, say, num } = useWords();
    const now = Date.now();
    const due = (r: Row) => Date.parse((r.first_reply_at ? r.resolution_due_at : r.due_at) ?? '') || null;
    const open = rows.map((r, i) => ({ r, item: items[i], at: due(r) })).filter(({ r }) => !ENDED.includes(r.status));
    const from = now - 12 * HOUR;
    const to = now + 48 * HOUR;
    const marks = [-12, 0, 12, 24, 36].map((h) => ({ at: now + h * HOUR, text: h < 0 ? tr('Late', 'متأخرة') : h === 0 ? '' : tr(`in ${num(h)} h`, `بعد ${num(h)} س`) }));
    const order = ['urgent', 'high', 'normal', 'low'];
    return (
        <div className="space-y-3">
            <Ribbon
                from={from} to={to} marks={marks} now={now} picked={picked} onPick={onPick} none={tr('Nothing waits here.', 'لا شيء ينتظر هنا.')}
                rows={order.map((key) => {
                    const mine = open.filter(({ r }) => r.priority === key);
                    return { id: key, title: say(PRIORITY.find(([v]) => v === key)![1]), note: tr(`${num(mine.length)} open`, `${num(mine.length)} مفتوحة`), items: mine.map(({ item, at }) => ({ ...item, from: at ?? to })) };
                })}
            />
            <p className="text-pretty text-xs text-carbon-500">{tr('Each ticket lies at the time it has to be answered or solved by. Those to the edge are later than that, or have no time set.', 'كل تذكرة في موضع موعد الرد عليها أو حلها. وما عند الحافة موعده أبعد، أو بلا موعد محدد.')}</p>
        </div>
    );
}
