'use client';

import { askFirst } from '@components/UI/Ask';
import axios from 'axios';
import { ExternalLink, Lock } from 'lucide-react';
import { APP_GROUPS, type Connector, CONNECTORS, SERVICES } from '@shared/connectors';
import Button from '@components/UI/Button';
import { HealthLine, whyOf } from './connection-health';
import { Badge, Empty, type Field, Loading, post, type Row, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';

const APPS: Record<string, Connector> = { ...SERVICES, ...CONNECTORS };

/** Apps of other companies that the automations and the assistant can work in. The keys go in here and are never shown again. */
export default function ConnectedApps({ onChange }: { onChange?: () => void }) {
    const { tr, say, day } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const list = useApi<Row[]>(admin ? '/api/connectors' : null);
    const health = useApi<Record<string, Row>>(admin ? '/api/integrations/health' : null);
    const { data, error } = list;
    const reload = () => { list.reload(); health.reload(); onChange?.(); };
    if (!admin) return <Empty icon={<Lock size={20} />} text={tr('Only admins of this workspace can connect apps.', 'ربط التطبيقات متاح لمديري مساحة العمل فقط.')} />;
    if (!data) return <Loading error={error} reload={reload} />;

    const connect = (app: string) => {
        const { name, fields } = APPS[app];
        dialogs.form(tr(`Connect ${name}`, `ربط ${name}`), {
            fields: fields.map((f, i): Field => ({ name: f.name, label: f.label, type: f.open ? 'text' : 'password', required: true, ...(i === fields.findIndex((x) => !x.open) ? { hint: ['Kept encrypted, and never shown again.', 'يُحفظ مشفّرًا ولا يُعرض مرة أخرى.'] } : {}) })),
            submit: tr('Connect', 'ربط'),
            save: (body: Row) => post(`/api/connectors/${app}`, body),
            onDone: (answer: Row) => {
                reload();
                if (answer?.checked === false) notice(tr(`Saved, but ${name} did not accept this key. Check it and paste it again.`, `حُفظ، لكن ${name} لم يقبل هذا المفتاح. راجعه ثم الصقه مرة أخرى.`), false);
                else if (answer?.receives === false) dialogs.open(tr(`${name} is connected`, `تم ربط ${name}`), <NoMessages name={name} address={answer.address} onDone={dialogs.close} />);
                else notice(answer?.checked ? tr(`${name} is connected.`, `تم ربط ${name}.`) : tr(`${name} is saved, but the key could not be checked.`, `حُفظ ${name}، لكن تعذر فحص المفتاح.`), true);
            },
        });
    };
    const test = async (row: Row) => {
        const { name } = APPS[row.app];
        const answer = await run(`test-${row.app}`, () => post(`/api/integrations/${row.connection.id}/test`));
        reload();
        if (!answer) return;
        if (answer.status !== 'ok') notice(say(whyOf(answer.reason_code)), false);
        else notice(answer.reason_code === 'unchecked' ? tr(`${name} has no way to check this. Try it from an automation.`, `لا يتيح ${name} فحص هذا الربط. جرّبه من إحدى الأتمتات.`) : tr(`${name} works.`, `${name} يعمل.`), true);
    };
    const remove = (row: Row) => {
        const { name } = APPS[row.app];
        dialogs.confirm(tr(`Disconnect ${name}`, `فصل ${name}`), tr('Its key is deleted here, and whatever uses it stops until it is connected again.', 'سيُحذف مفتاحه من هنا، وسيتوقف كل ما يستخدمه حتى تربطه من جديد.'), tr('Disconnect', 'فصل'), () => axios.delete(`/api/integrations/${row.connection.id}`), reload);
    };

    const card = (row: Row) => {
        const { name, about, help, fields } = APPS[row.app];
        const c: Row | null = row.connection;
        const lost = c?.status === 'expired';
        const byKey = fields.length > 0;
        const ready = row.login === true || byKey;
        const state = !c ? (ready ? null : ['neutral', tr('Setup needed', 'يحتاج إلى إعداد')] as const)
            : c.disabled ? ['neutral', tr('Off', 'متوقف')] as const
            : lost ? ['bad', tr('Connect again', 'أعد الربط')] as const
            : c.checked === false ? ['bad', tr('Key not accepted', 'المفتاح مرفوض')] as const
            : ['good', tr('Connected', 'مربوط')] as const;
        return (
            <li key={row.app} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-carbon-200 bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h3 className="text-body font-semibold text-carbon-900">{name}</h3>
                        <p className="mt-0.5 text-pretty text-body-sm text-carbon-600">{say(about)}</p>
                    </div>
                    {state && <Badge tone={state[0]}>{state[1]}</Badge>}
                </div>
                {c && <p className="truncate text-xs text-carbon-500">{c.account && <><bdi>{c.account}</bdi> · </>}{day(c.connected_at)}</p>}
                {c && !c.disabled && (lost ? <p className="text-pretty text-xs text-error">{say(whyOf(c.error_code))}</p> : <HealthLine health={health.data?.[c.id]} />)}
                {!c && !ready && <p className="text-pretty text-xs text-carbon-500">{tr('The administrator of the platform has to switch this app on first.', 'على مدير المنصة تفعيل هذا التطبيق أولًا.')}</p>}
                <div className="mt-auto flex flex-wrap items-center gap-2">
                    {row.login === true && <a href={`/integrations/connect/${row.app}`} aria-label={c ? tr(`Sign in to ${name} again`, `تسجيل الدخول إلى ${name} من جديد`) : tr(`Sign in to ${name}`, `تسجيل الدخول إلى ${name}`)} className={`inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold ${c && !lost ? 'border border-carbon-200 text-carbon-700 hover:bg-carbon-50' : 'bg-carbon-900 text-carbon-0 hover:bg-carbon-800'}`}>{c ? tr('Sign in again', 'الدخول من جديد') : tr('Sign in', 'تسجيل الدخول')}</a>}
                    {byKey && <Button size="sm" variant={c || row.login === true ? 'secondary' : 'primary'} aria-label={c ? tr(`Change the key of ${name}`, `تغيير مفتاح ${name}`) : tr(`Connect ${name}`, `ربط ${name}`)} onClick={() => connect(row.app)}>{c ? tr('Change key', 'تغيير المفتاح') : row.login === true ? tr('Use a key', 'استخدام مفتاح') : tr('Connect', 'ربط')}</Button>}
                    {c && !c.disabled && <Button size="sm" variant="ghost" loading={busy === `test-${row.app}`} aria-label={tr(`Test ${name}`, `فحص ${name}`)} onClick={() => void test(row)}>{tr('Test', 'فحص')}</Button>}
                    {c && <Button size="sm" variant="ghost" loading={busy === row.app} aria-label={c.disabled ? tr(`Switch on ${name}`, `تشغيل ${name}`) : tr(`Switch off ${name}`, `إيقاف ${name}`)} onClick={() => void (c.disabled ? Promise.resolve(true) : askFirst({ title: tr(`Switch off ${name}?`, `إيقاف ${name}؟`), text: tr('Automations and sections that use it stop reaching it until you switch it on. The key stays saved.', 'لن تصل إليه الأتمتة والأقسام التي تستخدمه حتى تشغله من جديد، ويبقى المفتاح محفوظًا.'), action: tr('Switch off', 'إيقاف') })).then((yes) => (yes ? run(row.app, () => axios.patch(`/api/integrations/${c.id}/${c.disabled ? 'enable' : 'disable'}`)).then(reload) : undefined))}>{c.disabled ? tr('Switch on', 'تشغيل') : tr('Switch off', 'إيقاف')}</Button>}
                    {c && <Button size="sm" variant="ghost" aria-label={tr(`Disconnect ${name}`, `فصل ${name}`)} onClick={() => remove(row)}>{tr('Disconnect', 'فصل')}</Button>}
                    {help && <a href={help} target="_blank" rel="noopener noreferrer" className="ms-auto inline-flex items-center gap-1 text-xs font-medium text-carbon-600 underline-offset-2 hover:text-carbon-900 hover:underline">{tr('Where is the key?', 'من أين أحضر المفتاح؟')}<ExternalLink size={12} aria-hidden /></a>}
                </div>
            </li>
        );
    };

    return (
        <section aria-label={tr('Apps you work with', 'التطبيقات التي تعمل بها')} className="space-y-8">
            <p className="max-w-2xl text-pretty text-body-sm text-carbon-600">{tr('Connect the apps you already work with. Your inbox, your customers and your automations then work in them.', 'اربط التطبيقات التي تعمل بها، ليعمل من خلالها صندوق الوارد وعملاؤك وأتمتاتك.')}</p>
            {APP_GROUPS.map((group) => (
                <div key={group.label[0]}>
                    <h2 className="mb-3 text-body font-bold text-carbon-900">{say(group.label)}</h2>
                    <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{group.apps.flatMap((app) => data.filter((row) => row.app === app)).map(card)}</ul>
                </div>
            ))}
        </section>
    );
}

/** The key works, but the messages of customers still go somewhere else. */
function NoMessages({ name, address, onDone }: { name: string; address?: string; onDone: () => void }) {
    const { tr } = useWords();
    return (
        <div className="space-y-4">
            <p className="text-pretty text-sm text-carbon-700">{address
                ? tr(`You can send from ${name}. To receive messages too, set this address for incoming messages of your number:`, `يمكنك الإرسال من ${name}. ولاستقبال الرسائل أيضًا، ضع هذا العنوان للرسائل الواردة إلى رقمك:`)
                : tr(`You can send from ${name}, but new messages do not arrive here yet. Connect it again in a few minutes.`, `يمكنك الإرسال من ${name}، لكن الرسائل الجديدة لا تصل إلى هنا بعد. أعد الربط بعد دقائق.`)}</p>
            {address && <p dir="ltr" className="select-all break-all rounded-lg border border-carbon-200 bg-carbon-50 px-3 py-2 font-mono text-xs text-carbon-800">{address}</p>}
            <Button onClick={onDone}>{tr('Done', 'تم')}</Button>
        </div>
    );
}
