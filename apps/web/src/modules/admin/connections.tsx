'use client';

import { Select } from '@components/Controls';
import { useState } from 'react';
import Button from '@components/UI/Button';
import { cn } from '@/lib/utils';
import { Badge, Empty, inputClass, Loading, Option, post, Row, useApi, useDialogs, useWords } from '../kit';
import { NETWORKS } from '../marketing/numbers';
import { Pager, SearchBox, useSearch } from './tenants';

const STATE: Record<string, readonly ['good' | 'bad' | 'neutral', readonly [string, string]]> = { connected: ['good', ['Connected', 'متصل']], expired: ['bad', ['Has to sign in again', 'يحتاج إلى إعادة الدخول']], off: ['neutral', ['Switched off', 'متوقف']] };
const WHY: readonly Option[] = [['app_secret', ['The secret of the Meta app is missing on the server, so nothing they send is accepted.', 'سر تطبيق Meta غير موجود على الخادم، لذلك لا يُقبل أي وارد.']], ['no_account', ['It has no account number, so what comes in cannot find its workspace.', 'لا يوجد رقم حساب، فلا يصل الوارد إلى مساحته.']]];

/** Every account that is signed in, in every workspace, and whether messages can go both ways. */
export default function Connections({ go }: { go: (room: string, id?: string) => void }) {
    const { tr, say, day, label, num } = useWords();
    const dialogs = useDialogs();
    const [page, setPage] = useState(1);
    const [provider, setProvider] = useState('');
    const [typed, setTyped, q] = useSearch(() => setPage(1));
    const { data, error, reload } = useApi<Row>(`/api/admin/connections?${new URLSearchParams({ q, provider, page: String(page) })}`);
    const way = (on: boolean | null, name: string) => on !== null && <Badge tone={on ? 'good' : 'warn'}>{name}: {on ? tr('yes', 'نعم') : tr('no', 'لا')}</Badge>;
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
                <SearchBox value={typed} onChange={setTyped} label={tr('Account or workspace', 'حساب أو مساحة عمل')} />
                <Select aria-label={tr('App', 'التطبيق')} value={provider} onChange={(e) => { setProvider(e.target.value); setPage(1); }} className={cn(inputClass, 'h-10 w-auto max-w-full')}><option value="">{tr('App: all', 'التطبيق: الكل')}</option>{(data?.providers ?? []).map((p: Row) => <option key={p.key} value={p.key}>{label(NETWORKS, p.key)} ({num(p.count)})</option>)}</Select>
            </div>
            {!data ? <Loading error={error} reload={reload} /> : !data.data.length ? <Empty text={tr('No account matches.', 'لا يوجد حساب مطابق.')} /> : (
                <ul className="divide-y divide-carbon-100 rounded-2xl border border-carbon-200 bg-card">{data.data.map((c: Row) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-body-sm">
                        <div className="min-w-0 flex-1 basis-56">
                            <p className="flex flex-wrap items-center gap-2"><bdi className="min-w-0 truncate font-medium">{c.name}</bdi><Badge tone={STATE[c.state][0]}>{say(STATE[c.state][1])}</Badge>{way(c.send, tr('Sends', 'يرسل'))}{way(c.receive, tr('Receives', 'يستقبل'))}</p>
                            <p className="mt-1 text-xs text-carbon-500">{label(NETWORKS, c.identifier)} · <button type="button" className="underline underline-offset-2" onClick={() => go('tenants', c.organization.id)}><bdi>{c.organization.name}</bdi></button> · {tr('since', 'منذ')} {day(c.created_at)}{c.token_expiration && <> · {tr('until', 'حتى')} {day(c.token_expiration)}</>}</p>
                            {(c.last_error || WHY.some(([k]) => k === c.why)) && <p dir="auto" className="mt-1 break-words text-xs text-carbon-600">{c.last_error ?? label(WHY, c.why)}</p>}
                        </div>
                        <Button size="sm" variant="ghost" aria-label={`${tr('Disconnect', 'فصل')} ${c.name}`} onClick={() => dialogs.confirm(tr('Disconnect', 'فصل'), tr(`${c.name} is signed out of ${c.organization.name}. Its scheduled posts and messages stop until somebody there signs in again.`, `سيُفصل ${c.name} عن ${c.organization.name}، وتتوقف منشوراته ورسائله حتى يعيد أحدهم الدخول.`), tr('Disconnect', 'فصل'), () => post(`/api/admin/connections/${c.id}/revoke`), reload)}>{tr('Disconnect', 'فصل')}</Button>
                    </li>
                ))}</ul>
            )}
            {data && <Pager page={page} last={data.last_page} onChange={setPage} />}
        </div>
    );
}
