'use client';

import axios from 'axios';
import { ExternalLink, Lock } from 'lucide-react';
import { CONNECTORS } from '@shared/connectors';
import Button from '@components/UI/Button';
import { Badge, Empty, type Field, Loading, post, type Row, useApi, useDialogs, useIsAdmin, useRun, useWords } from './kit';

/** Apps of other companies that the automations and the assistant can work in. The keys go in here and are never shown again. */
export default function ConnectedApps() {
    const { tr, say, day } = useWords();
    const admin = useIsAdmin();
    const dialogs = useDialogs();
    const { busy, run, notice } = useRun();
    const { data, error, reload } = useApi<Row[]>(admin ? '/api/connectors' : null);
    if (!admin) return <Empty icon={<Lock size={20} />} text={tr('Only admins of this workspace can connect apps.', 'ربط التطبيقات متاح لمديري مساحة العمل فقط.')} />;
    if (!data) return <Loading error={error} reload={reload} />;

    const connect = (app: string) => {
        const { name, fields } = CONNECTORS[app];
        dialogs.form(tr(`Connect ${name}`, `ربط ${name}`), {
            fields: fields.map((f, i): Field => ({ name: f.name, label: f.label, type: 'password', required: true, ...(i === 0 ? { hint: ['Kept encrypted, and never shown again.', 'يُحفظ مشفّرًا ولا يُعرض مرة أخرى.'] } : {}) })),
            submit: tr('Connect', 'ربط'),
            save: (body: Row) => post(`/api/connectors/${app}`, body),
            onDone: (answer: Row) => {
                reload();
                if (answer?.checked === false) notice(tr(`Saved, but ${name} did not accept this key. Check it and paste it again.`, `حُفظ، لكن ${name} لم يقبل هذا المفتاح. راجعه ثم الصقه مرة أخرى.`), false);
                else notice(answer?.checked ? tr(`${name} is connected.`, `تم ربط ${name}.`) : tr(`${name} is saved. Try it from an automation.`, `حُفظ ${name}. جرّبه من إحدى الأتمتات.`), true);
            },
        });
    };
    const remove = (row: Row) => {
        const { name } = CONNECTORS[row.app];
        dialogs.confirm(tr(`Disconnect ${name}`, `فصل ${name}`), tr('Its key is deleted here, and the automations that use it will fail until it is connected again.', 'سيُحذف مفتاحه من هنا، وستفشل الأتمتات التي تستخدمه حتى تربطه من جديد.'), tr('Disconnect', 'فصل'), () => axios.delete(`/api/integrations/${row.connection.id}`), reload);
    };

    return (
        <section aria-label={tr('Apps for your automations', 'تطبيقات للأتمتة')}>
            <p className="mb-4 max-w-2xl text-body-sm text-carbon-600">{tr('Connect the apps you already work with. Your automations can then post, add records and look things up in them.', 'اربط التطبيقات التي تعمل بها، لتنشر أتمتاتك فيها وتضيف السجلات وتبحث.')}</p>
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.map((row) => {
                    const { name, about, help } = CONNECTORS[row.app];
                    const c: Row | null = row.connection;
                    return (
                        <li key={row.app} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-carbon-200 bg-card p-4">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <h3 className="text-body font-semibold text-carbon-900">{name}</h3>
                                    <p className="mt-0.5 text-body-sm text-carbon-600">{say(about)}</p>
                                </div>
                                {c && <Badge tone={c.disabled ? 'neutral' : c.checked === false ? 'bad' : 'good'}>{c.disabled ? tr('Off', 'متوقف') : c.checked === false ? tr('Key not accepted', 'المفتاح مرفوض') : tr('Connected', 'مربوط')}</Badge>}
                            </div>
                            {c && <p className="truncate text-xs text-carbon-500">{c.account && <><bdi>{c.account}</bdi> · </>}{day(c.connected_at)}</p>}
                            <div className="mt-auto flex flex-wrap items-center gap-2">
                                <Button size="sm" variant={c ? 'secondary' : 'primary'} aria-label={c ? tr(`Change the key of ${name}`, `تغيير مفتاح ${name}`) : tr(`Connect ${name}`, `ربط ${name}`)} onClick={() => connect(row.app)}>{c ? tr('Change key', 'تغيير المفتاح') : tr('Connect', 'ربط')}</Button>
                                {c && <Button size="sm" variant="ghost" loading={busy === row.app} aria-label={c.disabled ? tr(`Switch on ${name}`, `تشغيل ${name}`) : tr(`Switch off ${name}`, `إيقاف ${name}`)} onClick={() => void run(row.app, () => axios.patch(`/api/integrations/${c.id}/${c.disabled ? 'enable' : 'disable'}`)).then(reload)}>{c.disabled ? tr('Switch on', 'تشغيل') : tr('Switch off', 'إيقاف')}</Button>}
                                {c && <Button size="sm" variant="ghost" aria-label={tr(`Disconnect ${name}`, `فصل ${name}`)} onClick={() => remove(row)}>{tr('Disconnect', 'فصل')}</Button>}
                                <a href={help} target="_blank" rel="noopener noreferrer" className="ms-auto inline-flex items-center gap-1 text-xs font-medium text-carbon-600 underline-offset-2 hover:text-carbon-900 hover:underline">{tr('Where is the key?', 'من أين أحضر المفتاح؟')}<ExternalLink size={12} aria-hidden /></a>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
