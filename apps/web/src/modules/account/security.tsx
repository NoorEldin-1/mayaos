'use client';

import { askFirst } from '@components/UI/Ask';
import axios from 'axios';
import { Copy, Laptop, Smartphone } from 'lucide-react';
import { FormEvent, useState } from 'react';
import InputField from '@components/Brand/InputField';
import PasswordRules from '@components/Brand/PasswordRules';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { fieldErrors, messageOf } from '../messages';
import { Badge, type Field, Loading, post, type Row, useApi, useDialogs, useRun, useWords } from '../kit';

const PATH = '/api/profile';

export default function Security({ person, reload }: { person: Row; reload: () => void }) {
    return (
        <div className="space-y-5">
            <Password person={person} reload={reload} />
            <TwoFactor />
            <Devices />
        </div>
    );
}

function Password({ person, reload }: { person: Row; reload: () => void }) {
    const { t, tr, lang } = useWords();
    const { notice } = useRun();
    const empty = { current_password: '', password: '', password_confirmation: '' };
    const [data, setData] = useState(empty);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const set = (name: keyof typeof data) => (e: { target: { value: string } }) => setData((d) => ({ ...d, [name]: e.target.value }));

    const save = async (e: FormEvent) => {
        e.preventDefault();
        if (busy) return;
        if (data.password !== data.password_confirmation) return setErrors({ password_confirmation: tr('The two passwords are not the same.', 'كلمتا المرور غير متطابقتين.') });
        setBusy(true);
        setErrors({});
        try {
            await axios.put(`${PATH}/password`, data);
            setData(empty);
            notice(tr('Password updated. Your other devices were signed out.', 'تم تحديث كلمة المرور، وخرج حسابك من الأجهزة الأخرى.'));
            reload();
        } catch (error) {
            const found = fieldErrors(error, lang);
            setErrors(Object.keys(found).length ? found : { form: messageOf(error, lang) });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Panel split title={t('profile.section.security')} sub={!person.has_password && person.provider_name ? t('profile.socialAccount').replace('{provider}', person.provider_name) : undefined}>
            <form onSubmit={(e) => void save(e)} className="space-y-4">
                {person.has_password && <InputField label={t('profile.currentPassword')} name="current_password" type="password" autoComplete="current-password" required value={data.current_password} onChange={set('current_password')} error={errors.current_password} />}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <InputField label={t('profile.newPassword')} name="password" type="password" autoComplete="new-password" required value={data.password} onChange={set('password')} error={errors.password} />
                    <InputField label={t('profile.confirmPassword')} name="password_confirmation" type="password" autoComplete="new-password" required value={data.password_confirmation} onChange={set('password_confirmation')} error={errors.password_confirmation} />
                </div>
                <PasswordRules value={data.password} />
                {errors.form && <p role="alert" className="text-body-sm text-error">{errors.form}</p>}
                <div className="flex justify-end"><Button type="submit" loading={busy}>{t('profile.savePassword')}</Button></div>
            </form>
        </Panel>
    );
}

function TwoFactor() {
    const { tr, lang } = useWords();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { data, error, reload } = useApi<Row>(`${PATH}/two-factor`);
    const [setup, setSetup] = useState<Row | null>(null);
    const [codes, setCodes] = useState<string[] | null>(null);
    const [code, setCode] = useState('');
    const [wrong, setWrong] = useState('');
    const title = tr('Two-factor authentication', 'التحقق بخطوتين');
    if (!data) return <Panel split title={title}><Loading error={error} reload={reload} /></Panel>;

    // Whoever signs in with another account has no password, and proves it with a code.
    const proof: Field[] = data.has_password
        ? [{ name: 'password', label: ['Your password', 'كلمة مرورك'], type: 'password', required: true }]
        : [{ name: 'code', label: ['Code from your app', 'الكود من التطبيق'], required: true }];
    const start = () => void run('start', () => post(`${PATH}/two-factor`)).then((r) => r && setSetup(r));
    const cancel = () => void run('cancel', () => axios.delete(`${PATH}/two-factor`)).then((r) => { if (r) { setSetup(null); setCode(''); setWrong(''); reload(); } });
    const confirm = async (e: FormEvent) => {
        e.preventDefault();
        setWrong('');
        try {
            const r = await post<Row>(`${PATH}/two-factor/confirm`, { code });
            setSetup(null);
            setCode('');
            setCodes(r.recovery_codes);
            reload();
            notice(tr('Two-factor authentication is on.', 'تم تفعيل التحقق بخطوتين.'));
        } catch (e) {
            setWrong(messageOf(e, lang));
        }
    };
    const showCodes = (renew: boolean) => dialogs.form(renew ? tr('New recovery codes', 'أكواد استرجاع جديدة') : tr('Recovery codes', 'أكواد الاسترجاع'), {
        fields: proof, submit: renew ? tr('Make new codes', 'إنشاء أكواد جديدة') : tr('Show', 'عرض'), save: (body) => post(`${PATH}/two-factor/recovery-codes`, { ...body, renew }), onDone: (r: Row) => setCodes(r.recovery_codes),
    });
    const turnOff = () => dialogs.form(tr('Turn off two-factor authentication', 'إيقاف التحقق بخطوتين'), {
        fields: proof, submit: tr('Turn off', 'إيقاف'), save: (body) => axios.delete(`${PATH}/two-factor`, { data: body }), onDone: () => { setCodes(null); reload(); notice(tr('Two-factor authentication is off.', 'تم إيقاف التحقق بخطوتين.')); },
    });

    return (
        <Panel split title={title} sub={tr('A code from your phone at every sign-in, so your password alone opens nothing.', 'كود من هاتفك عند كل دخول، فلا تكفي كلمة المرور وحدها.')} action={data.enabled ? <Badge tone="good">{tr('On', 'مفعّل')}</Badge> : <Badge>{tr('Off', 'متوقف')}</Badge>}>
            {!data.enabled && !setup && (
                <Button loading={busy === 'start'} onClick={start}>{data.pending ? tr('Continue the setup', 'متابعة الإعداد') : tr('Turn on', 'تفعيل')}</Button>
            )}
            {setup && (
                <form onSubmit={(e) => void confirm(e)} className="flex flex-col gap-5 sm:flex-row">
                    {/* The picture is black on white: phones cannot read it on a dark card. */}
                    <img src={setup.qr} alt={tr('QR code for your authenticator app', 'رمز QR لتطبيق المصادقة')} width={180} height={180} className="size-[180px] shrink-0 rounded-lg border border-carbon-200 bg-white" />
                    <div className="min-w-0 flex-1 space-y-4">
                        <ol className="list-decimal space-y-2 ps-5 text-pretty text-body-sm text-carbon-700">
                            <li>{tr('Open an authenticator app on your phone, such as Google Authenticator, and scan the picture.', 'افتح تطبيق مصادقة على هاتفك مثل Google Authenticator وامسح الصورة.')}</li>
                            <li>{tr('If you cannot scan it, type this key:', 'إذا تعذر المسح فاكتب هذا المفتاح:')} <code dir="ltr" data-key className="block break-all font-mono text-xs text-carbon-900">{setup.key}</code></li>
                            <li>{tr('Write the code that the app shows.', 'اكتب الكود الظاهر في التطبيق.')}</li>
                        </ol>
                        <InputField label={tr('Code', 'الكود')} name="code" type="text" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={(e) => setCode(e.target.value)} error={wrong} />
                        <div className="flex flex-wrap gap-2">
                            <Button type="submit">{tr('Confirm', 'تأكيد')}</Button>
                            <Button type="button" variant="ghost" loading={busy === 'cancel'} onClick={cancel}>{tr('Cancel the setup', 'إلغاء الإعداد')}</Button>
                        </div>
                    </div>
                </form>
            )}
            {codes && (
                <div className="mb-5 space-y-3 rounded-xl border border-carbon-200 bg-carbon-50 p-4">
                    <p className="text-pretty text-body-sm text-carbon-700">{tr('Keep these codes somewhere safe. Each one opens your account once if you lose your phone.', 'احفظ هذه الأكواد في مكان آمن. كل كود يفتح حسابك مرة واحدة إذا فقدت هاتفك.')}</p>
                    <ul dir="ltr" aria-label={tr('Recovery codes', 'أكواد الاسترجاع')} className="grid grid-cols-1 gap-1.5 font-mono text-xs text-carbon-900 sm:grid-cols-2">{codes.map((c) => <li key={c} className="break-all">{c}</li>)}</ul>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" onClick={() => void run('copy', () => navigator.clipboard.writeText(codes.join('\n')).then(() => true), tr('Copied.', 'تم النسخ.'))}><Copy size={14} />{tr('Copy', 'نسخ')}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setCodes(null)}>{tr('I saved them', 'حفظتها')}</Button>
                    </div>
                </div>
            )}
            {data.enabled && (
                <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => showCodes(false)}>{tr('Show recovery codes', 'عرض أكواد الاسترجاع')}</Button>
                    <Button variant="secondary" onClick={() => showCodes(true)}>{tr('New recovery codes', 'أكواد استرجاع جديدة')}</Button>
                    <Button variant="ghost" onClick={turnOff}>{tr('Turn off', 'إيقاف')}</Button>
                </div>
            )}
        </Panel>
    );
}

function Devices() {
    const { tr, moment } = useWords();
    const { busy, run } = useRun();
    const { data, error, reload } = useApi<{ sessions: Row[] }>(`${PATH}/sessions`);
    const done = tr('Signed out.', 'تم تسجيل الخروج.');
    const end = async (id: string, device: string) => await askFirst({ title: tr('Sign out this device?', 'تسجيل الخروج من هذا الجهاز؟'), text: tr(`“${device}” will need the password to open your account again.`, `سيحتاج «${device}» إلى كلمة المرور ليفتح حسابك من جديد.`), action: tr('Sign out', 'خروج') }) && void run(id, () => post(`${PATH}/sessions/${id}/revoke`), done).then((r) => r && reload());
    const others = async () => await askFirst({ title: tr('Sign out the other devices?', 'تسجيل الخروج من الأجهزة الأخرى؟'), text: tr('Every device except this one will need the password again.', 'ستحتاج كل الأجهزة عدا هذا إلى كلمة المرور من جديد.'), action: tr('Sign out the others', 'خروج من الباقي') }) && void run('others', () => post(`${PATH}/sessions/revoke-others`), done).then((r) => r && reload());

    return (
        <Panel
            split title={tr('Devices where you are signed in', 'الأجهزة المسجل عليها حسابك')} bodyClassName="px-5"
            action={data && data.sessions.length > 1 && <Button size="sm" variant="secondary" loading={busy === 'others'} onClick={() => void others()}>{tr('Sign out the others', 'خروج من الباقي')}</Button>}
        >
            {!data ? <div className="py-5"><Loading error={error} reload={reload} /></div> : (
                <ul className="divide-y divide-carbon-100">
                    {data.sessions.map((s) => (
                        <li key={s.id} className="flex items-center gap-3 py-3.5">
                            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-carbon-100 text-carbon-600">{/iOS|Android/.test(s.device) ? <Smartphone size={17} /> : <Laptop size={17} />}</span>
                            <div className="min-w-0 flex-1">
                                <p className="flex flex-wrap items-center gap-2 text-body-sm font-medium text-carbon-900">
                                    <bdi>{s.device}</bdi>
                                    {s.current && <Badge tone="good">{tr('This device', 'هذا الجهاز')}</Badge>}
                                    {s.support && <Badge tone="warn">{tr('Support', 'الدعم')}</Badge>}
                                </p>
                                <p className="text-xs text-carbon-500">{moment(s.last_active)}{s.ip && <> · <bdi dir="ltr">{s.ip}</bdi></>}</p>
                            </div>
                            {!s.current && <Button size="sm" variant="ghost" loading={busy === s.id} onClick={() => void end(s.id, s.device)}>{tr('Sign out', 'خروج')}</Button>}
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    );
}
