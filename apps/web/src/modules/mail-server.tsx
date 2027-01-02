'use client';

import axios from 'axios';
import { Lock, Send } from 'lucide-react';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Badge, Empty, Form, inputClass, Loading, type Option, post, type Row, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';

const SECURITY: readonly Option[] = [['tls', ['TLS (port 587)', 'TLS (منفذ 587)']], ['ssl', ['SSL (port 465)', 'SSL (منفذ 465)']], ['none', ['None', 'بدون']]];
const PATH = '/api/settings/mail';

/** The mail server that emails to customers leave from. It is used only after a test email arrived. */
export default function MailServer() {
    const { tr, moment } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { data, error, reload, setData } = useApi<Row>(admin ? PATH : null);
    const [to, setTo] = useState('');
    /** A new form after each save, so a typed password does not stay on the screen. */
    const [turn, setTurn] = useState(0);
    if (!admin) return <Empty icon={<Lock size={20} />} text={tr('Only admins of this workspace can change the mail server.', 'تعديل خادم البريد متاح لمديري مساحة العمل فقط.')} />;
    if (!data) return <Loading error={error} reload={reload} />;
    const s: Row | null = data.settings;
    const test = () => void run('test', () => post(`${PATH}/test`, to.trim() ? { to: to.trim() } : {}), tr('The test email was sent. Your emails now leave from this server.', 'أُرسلت رسالة التجربة. رسائلك تخرج من هذا الخادم الآن.')).then((r) => r && setData(r));

    return (
        <div className="space-y-5">
            <Panel
                split title={tr('Your mail server', 'خادم بريدك')}
                sub={data.platform_ready
                    ? tr('Emails to your customers leave from here. Without it they leave from the address of the platform.', 'تخرج منه رسائل البريد إلى عملائك. وبدونه تخرج من عنوان المنصة.')
                    : tr('Emails to your customers leave from here. Without it no email can be sent.', 'تخرج منه رسائل البريد إلى عملائك. وبدونه لا يمكن إرسال أي رسالة.')}
            >
                <p role="status" className="mb-5 flex flex-wrap items-center gap-2 text-body-sm text-carbon-600">
                    {!s ? <Badge>{tr('Not set up', 'غير مُعد')}</Badge> : s.is_active ? <Badge tone="good">{tr('In use', 'قيد الاستخدام')}</Badge> : <Badge tone="warn">{tr('Not tested yet', 'لم يُجرَّب بعد')}</Badge>}
                    {s?.verified_at && <span>{tr('Last test', 'آخر تجربة')}: {moment(s.verified_at)}</span>}
                </p>
                <Form
                    key={turn} initial={{ port: 587, ...s }}
                    fields={[
                        { name: 'host', label: ['Server', 'الخادم'], type: 'text', required: true, half: true, hint: ['For example smtp.example.com', 'مثل smtp.example.com'] },
                        { name: 'encryption', label: ['Security', 'التأمين'], type: 'select', options: SECURITY, half: true },
                        { name: 'port', label: ['Port', 'المنفذ'], type: 'number', step: '1', required: true, half: true },
                        { name: 'username', label: ['User name', 'اسم المستخدم'], half: true },
                        { name: 'password', label: ['Password', 'كلمة المرور'], type: 'password', half: true, hint: s?.has_password ? ['Leave it empty to keep the saved one.', 'اتركها فارغة للاحتفاظ بالمحفوظة.'] : ['Kept encrypted. Nobody can read it again.', 'تُحفظ مشفّرة ولا يمكن لأحد قراءتها بعد ذلك.'] },
                        { name: 'from_address', label: ['Sender address', 'عنوان المرسل'], type: 'email', required: true, half: true },
                        { name: 'from_name', label: ['Sender name', 'اسم المرسل'], half: true, hint: ['Empty means the name of the workspace.', 'إن تُرك فارغًا نستخدم اسم مساحة العمل.'] },
                    ]}
                    save={(body) => axios.put(PATH, body).then((r) => r.data)}
                    onDone={(r) => { setData(r); setTurn((n) => n + 1); notice(r.settings.is_active ? tr('Saved.', 'تم الحفظ.') : tr('Saved. Send a test email to start using it.', 'تم الحفظ. أرسل رسالة تجربة لبدء استخدامه.')); }}
                />
            </Panel>
            {s && (
                <Panel split title={tr('Send a test email', 'إرسال رسالة تجربة')} sub={tr('The server is used only after a test succeeds.', 'لا نستخدم الخادم إلا بعد نجاح التجربة.')}>
                    <div className="flex flex-wrap items-center gap-2">
                        <input type="email" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} aria-label={tr('Send the test to', 'إرسال التجربة إلى')} placeholder={s.from_address} className={`${inputClass} h-10 min-w-0 flex-1 basis-56 rtl:text-right`} />
                        <Button type="button" loading={busy === 'test'} onClick={test}>{busy !== 'test' && <Send size={16} className="rtl:-scale-x-100" />}{tr('Send test', 'إرسال تجربة')}</Button>
                        <Button type="button" variant="ghost" onClick={() => dialogs.confirm(tr('Remove the mail server', 'إزالة خادم البريد'), data.platform_ready ? tr('Emails will leave from the address of the platform again.', 'ستخرج الرسائل من عنوان المنصة من جديد.') : tr('No email can be sent until you add a server again.', 'لن يمكن إرسال أي بريد حتى تضيف خادمًا من جديد.'), tr('Remove', 'إزالة'), () => axios.delete(PATH), () => { setTurn((n) => n + 1); reload(); })}>{tr('Remove', 'إزالة')}</Button>
                    </div>
                </Panel>
            )}
        </div>
    );
}
