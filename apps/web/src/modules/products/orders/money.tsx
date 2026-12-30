'use client';

/** What the customer paid, and the bill of an order. */
import { FormEvent, useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { useModalStore } from '@stores/useModalStore';
import { inputClass, Row, useWords } from '../../kit';
import { messageOf } from '../../messages';
import { orders } from '../store';
import { billed, Label } from './form';
import { cents, METHOD, PAYMENT } from './words';

/** Only a part payment asks how much: every other answer already says it, so the word and the number never disagree. */
export function PaymentForm({ order, onDone }: { order: Row; onDone: () => void }) {
    const { tr, lang, say, money } = useWords();
    const { close, leave, touch } = useModalStore();
    const { total, amountPaid: held, currency } = order.totals;
    const invoiced = billed(order);
    // Money that goes back on a bill is written in Finance, so what is less than was paid is not offered here.
    const choices = PAYMENT.filter(([s]) => !invoiced || !held || s === 'paid' || (s === 'partial' && held < total - 0.005));
    const [status, setStatus] = useState<string>(choices.some(([s]) => s === order.paymentStatus) ? order.paymentStatus : 'paid');
    const [amount, setAmount] = useState(held > 0 ? String(held) : '');
    const [method, setMethod] = useState(order.paymentMethod ?? '');
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    const cash = (n: number) => money(n, currency);
    const typed = Number(amount) || 0;
    const floor = invoiced ? held : 0;
    const send = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setProblem('');
        try {
            await orders('order.setPayment', { id: order.id, paymentStatus: status, ...(status === 'partial' ? { amount: typed } : {}), ...(method ? { method } : {}) });
            close();
            onDone();
        } catch (error) {
            setProblem(messageOf(error, lang));
            setBusy(false);
        }
    };
    const box = cn(inputClass, 'h-10');
    return (
        <form onSubmit={(e) => void send(e)} className="space-y-5">
            <p className="flex items-baseline justify-between gap-3 border-b border-carbon-100 pb-3 text-body-sm text-carbon-500">{tr('Total', 'الإجمالي')}<b className="text-lg tabular-nums text-carbon-900">{cash(total)}</b></p>
            {invoiced && <p className="rounded-lg bg-carbon-50 px-3 py-2 text-xs text-carbon-600">{tr(`This pays invoice ${order.invoiceNumber}. Money that goes back is recorded in Finance.`, `هذا يسدد الفاتورة ${order.invoiceNumber}. رد المبالغ يُسجل في المالية.`)}</p>}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Label text={tr('Payment', 'الدفع')}><select value={status} onChange={(e) => { touch(); setStatus(e.target.value); }} className={box}>{choices.map(([s, w]) => <option key={s} value={s}>{say(w)}</option>)}</select></Label>
                <Label text={tr('Payment method', 'طريقة الدفع')}><select value={method} onChange={(e) => { touch(); setMethod(e.target.value); }} className={box}>{METHOD.map(([s, w]) => <option key={s} value={s}>{say(w)}</option>)}</select></Label>
                {status === 'partial' && (
                    <Label wide text={tr('Received so far', 'المبلغ المستلم حتى الآن')} hint={floor > 0 ? tr(`At least ${cash(floor)} is already on the invoice. All of it is “Paid”.`, `على الفاتورة بالفعل ${cash(floor)} على الأقل. السداد الكامل هو «مدفوع».`) : tr('The whole total is “Paid”.', 'سداد الإجمالي كله هو «مدفوع».')}>
                        <input required type="number" min={Math.max(floor, 0.01)} max={total} step="0.01" value={amount} onChange={(e) => { touch(); setAmount(e.target.value); }} className={box} />
                    </Label>
                )}
            </div>
            <p className="text-body-sm text-carbon-600">{status === 'partial' ? tr(`Records ${cash(typed)} as received, and ${cash(Math.max(0, cents(total - typed)))} stays owed.`, `يسجّل استلام ${cash(typed)}، ويبقى ${cash(Math.max(0, cents(total - typed)))}.`) : status === 'paid' ? tr(`Records all ${cash(total)} as received.`, `يسجّل استلام المبلغ كاملًا ${cash(total)}.`) : tr('Records nothing as received for this order.', 'لا يسجّل أي مبلغ مستلم على هذا الطلب.')}</p>
            {problem && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-body-sm text-red-800 dark:text-red-300">{problem}</p>}
            <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="ghost" onClick={leave}>{tr('Cancel', 'إلغاء')}</Button><Button type="submit" loading={busy}>{tr('Record payment', 'تسجيل الدفعة')}</Button></div>
        </form>
    );
}

export function InvoiceForm({ order, onDone }: { order: Row; onDone: (number: string) => void }) {
    const { tr, lang } = useWords();
    const { close } = useModalStore();
    const [issue, setIssue] = useState(false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    const send = async () => {
        setBusy(true);
        setProblem('');
        try {
            const { invoice } = await orders('order.createInvoice', { id: order.id, send: issue });
            close();
            onDone(invoice.invoiceNumber);
        } catch (error) {
            setProblem(messageOf(error, lang));
            setBusy(false);
        }
    };
    return (
        <div className="space-y-5">
            <p className="text-body-sm text-carbon-600">{tr('Creates an invoice in Finance with these exact items and totals. What was already received is recorded on it.', 'تُنشأ فاتورة في المالية بنفس البنود والأرقام، ويُسجل عليها ما استُلم من قبل.')}</p>
            <label className="flex items-start gap-2.5 text-sm font-medium text-carbon-800">
                <input type="checkbox" checked={issue} onChange={(e) => setIssue(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-pulse-600" />
                <span>{tr('Mark it as sent now', 'اعتبارها مرسلة الآن')}<span className="block text-xs font-normal text-carbon-500">{tr('It can no longer be edited. You bring it to the customer from Finance. Left off, it stays a draft.', 'لا يمكن تعديلها بعد ذلك، وتوصلها للعميل من المالية. بدونه تبقى مسودة.')}</span></span>
            </label>
            {problem && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-body-sm text-red-800 dark:text-red-300">{problem}</p>}
            <div className="flex flex-wrap justify-end gap-2"><Button variant="ghost" onClick={close}>{tr('Cancel', 'إلغاء')}</Button><Button loading={busy} onClick={() => void send()}>{tr('Create invoice', 'إنشاء الفاتورة')}</Button></div>
        </div>
    );
}
