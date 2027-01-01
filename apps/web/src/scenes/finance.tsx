'use client';

/** The money of the business as a stream: what comes in, what is still to come, and where it goes. */
import { ReactNode } from 'react';
import { Card, Details, Flow, Stage, type Stream, usePicked } from '@components/Scene';
import Button from '@components/UI/Button';
import { Row, useWords } from '@/modules/kit';

export function MoneyScene({ data, go, children }: { data: Row; go: (tab: string) => void; children: ReactNode }) {
    const { tr, money } = useWords();
    const cash = (n: number) => money(n, data.currency);
    const now = tr('This month', 'هذا الشهر');
    const open = (tab: string, words: string) => ({ onOpen: () => go(tab), open: words });
    const invoices = open('invoices', tr('Go to the invoices', 'إلى الفواتير'));
    const due = Math.max(0, data.outstanding - data.overdue.value);
    const into: Stream[] = [
        { id: 'income', title: tr('Income', 'الدخل'), value: cash(data.this_month.income), amount: data.this_month.income, when: now, status: tr('Received', 'وصل'), tone: 'good', note: tr('Invoices that were paid this month.', 'الفواتير التي دُفعت هذا الشهر.'), ...invoices },
        { id: 'due', title: tr('Not due yet', 'لم يحن موعدها'), value: cash(due), amount: due, status: tr('Waiting', 'بانتظار السداد'), tone: 'neutral', note: tr('Sent invoices whose day has not come.', 'فواتير أُرسلت ولم يحن موعد سدادها.'), ...invoices },
        { id: 'late', title: tr('Past their day', 'فات موعدها'), value: cash(data.overdue.value), amount: data.overdue.value, status: data.overdue.count ? tr(`${data.overdue.count} late`, `${data.overdue.count} متأخرة`) : tr('None late', 'لا متأخرات'), tone: data.overdue.count ? 'bad' : 'good', note: tr('Sent invoices that should have been paid already.', 'فواتير كان يجب أن تُدفع قبل اليوم.'), ...open('collections', tr('Go to collections', 'إلى التحصيل')) },
    ];
    const out: Stream[] = data.categories.map((c: Row) => ({ id: `c-${c.name}`, title: c.name, value: cash(c.value), amount: c.value, when: tr('Last 90 days', 'آخر 90 يومًا'), ...open('expenses', tr('Go to the expenses', 'إلى المصروفات')) }));
    const [item, pick] = usePicked<Stream>([...into, ...out]);
    const net = data.this_month.income - data.this_month.expenses;
    return (
        <Stage
            id="finance" label={tr('money coming in and going out', 'الأموال الداخلة والخارجة')}
            scene={(
                <>
                    <Flow core={{ value: cash(net), label: tr('net this month', 'الصافي هذا الشهر') }} into={into} out={out} names={[tr('Comes in', 'داخل'), tr('Goes out, last 90 days', 'خارج، آخر 90 يومًا')]} picked={item?.id} onPick={pick} />
                    {!out.length && <p className="mt-3 text-center text-xs text-carbon-500">{tr('Expenses you add are drawn on the other side.', 'المصروفات التي تضيفها تُرسم في الجهة الأخرى.')}</p>}
                </>
            )}
            panel={(
                <Details item={item} eyebrow={item?.id.startsWith('c-') ? tr('Goes out', 'خارج') : tr('Comes in', 'داخل')}>
                    <Card title={tr('What should be left', 'المتوقع أن يتبقى')}>
                        <ul className="space-y-1.5 text-body-sm">{data.forecast.map((f: Row) => <li key={f.days} className="flex items-baseline justify-between gap-3"><span className="text-carbon-500">{tr(`After ${f.days} days`, `بعد ${f.days} يومًا`)}</span><span dir="auto" className={f.net < 0 ? 'font-semibold tabular-nums text-error' : 'font-semibold tabular-nums text-carbon-900'}>{cash(f.net)}</span></li>)}</ul>
                    </Card>
                    {item?.id === 'due' && due === 0 && <Button size="sm" variant="secondary" onClick={() => go('invoices')}>{tr('Write an invoice', 'كتابة فاتورة')}</Button>}
                </Details>
            )}
            list={children}
        />
    );
}
