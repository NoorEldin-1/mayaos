'use client';

import { Check } from '@components/Controls';
import axios from 'axios';
import { useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { Loading, type Row, useApi, useRun, useWords, type Words } from './kit';

const PATH = '/api/settings/notifications';
type Line = [key: string, name: Words, about: Words];
/** The part of the preferences, its title, and its switches. */
const GROUPS: [group: string, title: Words, lines: Line[]][] = [
    ['account', ['Updates', 'المستجدات'], [
        ['product', ['Product updates', 'تحديثات المنتج'], ['New features and improvements.', 'المميزات والتحسينات الجديدة.']],
        ['digest', ['Weekly digest', 'الملخص الأسبوعي'], ['The numbers of your workspace, every Monday.', 'أرقام مساحة عملك كل يوم اثنين.']],
        ['mentions', ['Mentions and assignments', 'الإشارات والإسناد'], ['When someone mentions you or gives you work.', 'عندما يشير إليك أحد أو يسند إليك عملًا.']],
    ]],
    ['account', ['Security', 'الأمان'], [
        ['signin', ['New sign-ins', 'تسجيلات الدخول الجديدة'], ['When your account opens on a new device.', 'عند فتح حسابك على جهاز جديد.']],
        ['password', ['Password changes', 'تغيير كلمة المرور'], ['When your password changes, also by email.', 'عند تغيير كلمة المرور، وبالبريد أيضًا.']],
    ]],
    ['account', ['Billing', 'الفواتير'], [
        ['invoices', ['Invoices and receipts', 'الفواتير والإيصالات'], ['When a payment is processed.', 'عند إتمام الدفع.']],
        ['trial', ['Trial and plan reminders', 'تذكيرات التجربة والباقة'], ['Before your trial or plan renews.', 'قبل تجديد التجربة أو الباقة.']],
        ['ai_usage', ['AI usage alerts', 'تنبيهات استهلاك الذكاء الاصطناعي'], ['When this month\u2019s AI is nearly used up, and when it is.', 'عند اقتراب استهلاك الشهر من نهايته وعند انتهائه.']],
    ]],
    ['email', ['Posts, by email', 'المنشورات عبر البريد'], [
        ['post_published', ['Post published', 'نُشر المنشور'], ['Each time one of your scheduled posts goes live.', 'كلما نُشر أحد منشوراتك المجدولة.']],
        ['post_failed', ['Post failed', 'فشل نشر المنشور'], ['When a post could not be published.', 'عند تعذر نشر منشور.']],
    ]],
    ['push', ['Posts, in the bell', 'المنشورات في الجرس'], [
        ['post_published', ['Post published', 'نُشر المنشور'], ['Each time one of your posts goes live.', 'كلما نُشر أحد منشوراتك.']],
        ['post_failed', ['Post failed', 'فشل نشر المنشور'], ['When a post could not be published.', 'عند تعذر نشر منشور.']],
    ]],
];

/** What a person is told about. The same on the account page and in the settings. */
export default function Alerts() {
    const { data, error, reload } = useApi<{ notification_prefs: Row }>(PATH);
    return data ? <Switches saved={data.notification_prefs} /> : <Loading error={error} reload={reload} />;
}

function Switches({ saved }: { saved: Row }) {
    const { tr, say } = useWords();
    const { busy, run } = useRun();
    const [prefs, setPrefs] = useState<Row>(saved);
    const [changed, setChanged] = useState(false);
    const flip = (group: string, key: string) => {
        setPrefs((p) => ({ ...p, [group]: { ...p[group], [key]: !p[group][key] } }));
        setChanged(true);
    };
    const save = () => void run('save', () => axios.put(PATH, { notification_prefs: prefs }), tr('Notification preferences saved.', 'تم حفظ تفضيلات الإشعارات.')).then((r) => r && setChanged(false));

    return (
        <Panel split title={tr('Notifications', 'الإشعارات')} sub={tr('Choose what we tell you about.', 'اختر ما تريد أن نخبرك به.')} action={<Button size="sm" disabled={!changed} loading={busy === 'save'} onClick={save}>{tr('Save', 'حفظ')}</Button>}>
            <div className="grid items-start gap-x-12 gap-y-7 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
                {GROUPS.map(([group, title, lines]) => (
                    <fieldset key={title[0]} className="space-y-3.5">
                        <legend className="mb-3 text-caption font-semibold text-carbon-500">{say(title)}</legend>
                        {lines.map(([key, name, about]) => (
                            <label key={key} className="flex cursor-pointer items-start justify-between gap-4">
                                <span className="min-w-0">
                                    <span className="block text-body-sm font-medium text-carbon-900">{say(name)}</span>
                                    <span className="block text-pretty text-xs text-carbon-500">{say(about)}</span>
                                </span>
                                <Check type="checkbox" checked={Boolean(prefs[group][key])} onChange={() => flip(group, key)} className="mt-0.5 shrink-0" />
                            </label>
                        ))}
                    </fieldset>
                ))}
            </div>
        </Panel>
    );
}
