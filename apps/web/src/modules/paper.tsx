'use client';

/** An invoice or a quote as the customer sees it: in the app, on its public page, and on paper. */
import { Printer } from 'lucide-react';
import { ReactNode } from 'react';
import Button from '@components/UI/Button';
import { Row, useWords } from './kit';

export function Paper({ title, business, row, facts }: { title: string; business?: string; row: Row; facts: [string, ReactNode][] }) {
    const { tr, money, num } = useWords();
    const cash = (n: number) => money(n, row.currency);
    return (
        <div id="invoice">
            <header className="flex flex-wrap justify-between gap-6">
                <div className="min-w-0"><h2 className="font-display text-2xl font-bold">{title} #{row.number}</h2><p dir="auto" className="text-carbon-600">{business}</p></div>
                <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-body-sm">
                    {facts.map(([name, value]) => [<dt key={name} className="text-carbon-500">{name}</dt>, <dd key={`${name}-value`} dir="auto" className="font-medium [overflow-wrap:anywhere]">{value}</dd>])}
                </dl>
            </header>
            <div className="relative mt-8 overflow-x-auto">
                <table className="w-full text-xs sm:text-body-sm">
                    <thead><tr className="border-b border-carbon-200 text-xs text-carbon-500"><th className="py-2 text-start font-medium">{tr('Description', 'الوصف')}</th><th className="e whitespace-nowrap px-1.5 py-2 text-end font-medium sm:px-2">{tr('Qty', 'الكمية')}</th><th className="e px-2 py-2 text-end font-medium">{tr('Price', 'السعر')}</th><th className="e py-2 text-end font-medium">{tr('Total', 'الإجمالي')}</th></tr></thead>
                    <tbody>
                        {row.items.map((i: Row, n: number) => <tr key={n} className="border-b border-carbon-100 tabular-nums"><td dir="auto" className="py-2">{i.description}{i.discount > 0 && <span className="block text-xs text-carbon-500">{tr('Discount', 'خصم')} {cash(i.discount)}</span>}</td><td className="e px-2 py-2 text-end">{num(i.quantity, 2)}</td><td className="e whitespace-nowrap px-1.5 py-2 text-end sm:px-2">{cash(i.unit_price)}</td><td className="e whitespace-nowrap py-2 text-end">{cash(i.quantity * i.unit_price - (i.discount ?? 0))}</td></tr>)}
                        <tr className="tabular-nums"><td colSpan={3} className="e pt-4 text-end text-carbon-500">{tr('Subtotal', 'المجموع')}</td><td className="e whitespace-nowrap pt-4 text-end">{cash(row.subtotal)}</td></tr>
                        {row.discount > 0 && <tr className="tabular-nums"><td colSpan={3} className="e text-end text-carbon-500">{tr('Discount', 'خصم')}</td><td className="e whitespace-nowrap text-end">{cash(-row.discount)}</td></tr>}
                        <tr className="tabular-nums"><td colSpan={3} className="e text-end text-carbon-500">{row.tax_inclusive ? tr('Tax inside the prices', 'ضريبة داخل الأسعار') : tr('Tax', 'الضريبة')} {num(row.tax_rate, 2)}%</td><td className="e whitespace-nowrap text-end">{cash(row.tax)}</td></tr>
                        <tr className="text-body font-bold tabular-nums"><td colSpan={3} className="e py-2 pe-2 text-end">{tr('Total', 'الإجمالي')}</td><td className="e whitespace-nowrap py-2 text-end"><b>{cash(row.total)}</b></td></tr>
                        {row.paid_amount > 0 && row.paid_amount < row.total && (
                            <>
                                <tr className="tabular-nums"><td colSpan={3} className="e text-end text-carbon-500">{tr('Paid', 'المدفوع')}</td><td className="e whitespace-nowrap text-end">{cash(row.paid_amount)}</td></tr>
                                <tr className="font-bold tabular-nums"><td colSpan={3} className="e py-1 text-end">{tr('Left to pay', 'المتبقي')}</td><td className="e whitespace-nowrap py-1 text-end">{cash(row.total - row.paid_amount)}</td></tr>
                            </>
                        )}
                        {row.credited > 0 && <tr className="tabular-nums"><td colSpan={3} className="e text-end text-carbon-500">{tr('Credit notes', 'الإشعارات الدائنة')}</td><td className="e whitespace-nowrap text-end">{cash(-row.credited)}</td></tr>}
                    </tbody>
                </table>
            </div>
            {row.notes && <p dir="auto" className="mt-6 whitespace-pre-wrap text-body-sm text-carbon-600">{row.notes}</p>}
        </div>
    );
}

const STYLE = 'body{font:14px/1.6 system-ui,sans-serif;color:#141414;padding:40px;max-width:760px;margin:auto;overflow-wrap:anywhere}h2{font-size:26px;margin:0}h3{font-size:16px}table{width:100%;border-collapse:collapse;margin:28px 0}th,td{padding:10px 6px;border-bottom:1px solid #ddd;text-align:start}.e{text-align:end}dl{display:grid;grid-template-columns:auto auto;gap:4px 24px;justify-content:start}dd{margin:0}header{display:flex;justify-content:space-between;gap:24px}.whitespace-pre-wrap{white-space:pre-wrap}button,.no-print{display:none}';

/** Prints one part of the page, by its id, in a window of its own. The browser can save it as PDF. */
export function printPart(id: string, title: string, css = ''): void {
    const page = window.open('', '_blank', 'width=800,height=900');
    const source = document.getElementById(id);
    if (!page || !source) return;
    const root = page.document.documentElement;
    root.lang = document.documentElement.lang;
    root.dir = document.documentElement.dir;
    page.document.title = title;
    const style = page.document.createElement('style');
    style.textContent = STYLE + css;
    page.document.head.append(style);
    page.document.body.append(page.document.importNode(source, true));
    // A picture that is not drawn yet would leave an empty place on the paper.
    void Promise.all([...page.document.images].map((i) => i.decode().catch(() => undefined))).then(() => { page.focus(); page.print(); });
}

export function PrintButton({ id, title, css }: { id: string; title: string; css?: string }) {
    const { tr } = useWords();
    return <Button variant="secondary" size="sm" onClick={() => printPart(id, title, css)}><Printer size={15} />{tr('Print or save as PDF', 'طباعة أو حفظ PDF')}</Button>;
}
