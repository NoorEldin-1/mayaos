'use client';

import { askFirst } from '@components/UI/Ask';
import axios from 'axios';
import { ChangeEvent, useRef } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { refresh } from '@/lib/inertia';
import { Badge, Form, type Row, useDialogs, useRun, useWords } from '../kit';

const MAX_PICTURE = 4 * 1024 * 1024;

/** The person: name, picture, address and time zone. */
export default function Person({ person, reload }: { person: Row; reload: () => void }) {
    const { t, tr, day } = useWords();
    const { busy, run, notice } = useRun();
    const file = useRef<HTMLInputElement>(null);
    const zones = Intl.supportedValuesOf('timeZone');
    const zone: string = person.timezone ?? 'UTC';
    const list = (zones.includes(zone) ? zones : [zone, ...zones]).map((z) => [z, [z, z]] as const);
    const again = () => { reload(); void refresh(); };

    const picture = (id: string | null) => axios.put('/api/profile/picture', { picture_id: id });
    const upload = (e: ChangeEvent<HTMLInputElement>) => {
        const chosen = e.target.files?.[0];
        e.target.value = '';
        if (!chosen) return;
        void run('picture', async () => {
            if (chosen.size > MAX_PICTURE) return notice(tr('Choose a picture smaller than 4 MB.', 'اختر صورة أصغر من 4 ميجابايت.'));
            const body = new FormData();
            body.append('file', chosen);
            const { data } = await axios.post<Row>('/api/media/upload', body);
            await picture(data.id);
            notice(tr('Picture updated.', 'تم تحديث الصورة.'));
            again();
        });
    };

    return (
        <div className="space-y-5">
            <Panel>
                <div className="flex flex-wrap items-center gap-4">
                    {person.picture
                        ? <img src={person.picture} alt={tr('Your picture', 'صورتك')} width={64} height={64} className="size-16 shrink-0 rounded-full object-cover" />
                        : <span className="grid size-16 shrink-0 place-items-center rounded-full bg-carbon-900 font-display text-2xl font-bold text-carbon-0">{person.name?.[0]?.toUpperCase() ?? 'U'}</span>}
                    <div className="min-w-0 flex-1">
                        <p className="font-display text-lg font-bold text-carbon-900"><bdi>{person.name}</bdi></p>
                        <p className="flex flex-wrap items-center gap-2 text-body-sm text-carbon-500"><bdi className="break-all">{person.email}</bdi>{!person.email_verified && <Badge tone="warn">{tr('Not verified', 'غير مؤكد')}</Badge>}</p>
                        {person.created_at && <p className="mt-0.5 text-xs text-carbon-500">{t('profile.memberSince')} {day(person.created_at)}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" onChange={upload} className="sr-only" tabIndex={-1} aria-label={tr('Choose a picture', 'اختيار صورة')} />
                        <Button size="sm" variant="secondary" loading={busy === 'picture'} onClick={() => file.current?.click()}>{tr('Change picture', 'تغيير الصورة')}</Button>
                        {person.picture && <Button size="sm" variant="ghost" loading={busy === 'remove'} onClick={() => void askFirst({ title: tr('Remove your picture?', 'إزالة صورتك؟'), text: tr('The first letter of your name is shown instead.', 'سيظهر أول حرف من اسمك بدلًا منها.'), action: tr('Remove', 'إزالة') }).then((yes) => (yes ? run('remove', () => picture(null)).then((r) => r && again()) : undefined))}>{tr('Remove', 'إزالة')}</Button>}
                    </div>
                </div>
            </Panel>
            <Panel split title={t('profile.section.account')}>
                <Form
                    key={person.email} initial={{ ...person, timezone: zone }}
                    fields={[
                        { name: 'name', label: ['Full name', 'الاسم الكامل'], required: true, half: true },
                        { name: 'email', label: ['Email address', 'البريد الإلكتروني'], type: 'email', required: true, half: true },
                        { name: 'current_password', label: ['Current password', 'كلمة المرور الحالية'], type: 'password', required: true, half: true, when: (v) => person.has_password && String(v.email).trim().toLowerCase() !== person.email.toLowerCase(), hint: ['Needed to change your email. We tell your old address too.', 'مطلوبة لتغيير بريدك، وسنُعلم عنوانك القديم أيضًا.'] },
                        { name: 'timezone', label: ['Time zone', 'المنطقة الزمنية'], type: 'select', options: list, half: true },
                    ]}
                    save={(body) => axios.put('/api/profile', body).then((r) => r.data)}
                    onDone={(r: Row) => { notice(r.email_changed ? tr(`Saved. Open the link we sent to ${r.user.email}.`, `تم الحفظ. افتح الرابط الذي أرسلناه إلى ${r.user.email}.`) : t('profile.profileSaved')); again(); }}
                />
            </Panel>
            <Leave person={person} />
        </div>
    );
}

function Leave({ person }: { person: Row }) {
    const { t } = useWords();
    const dialogs = useDialogs();
    const ask = () => dialogs.form(t('profile.deleteAccount'), {
        fields: [
            ...(person.has_password ? [{ name: 'password', label: ['Your current password', 'كلمة مرورك الحالية'], type: 'password', required: true } as const] : []),
            { name: 'confirm', label: ['Type DELETE to confirm', 'اكتب DELETE للتأكيد'], required: true },
        ],
        submit: t('profile.deleteBtn'),
        save: (body) => axios.delete('/api/profile', { data: body }),
        onDone: () => window.location.assign('/login'),
    });
    return (
        <Panel split title={t('profile.section.danger')}>
            <p className="mb-4 text-pretty text-body-sm text-carbon-600">{t('profile.deleteWarning')}</p>
            <Button variant="secondary" className="text-error" onClick={ask}>{t('profile.deleteAccount')}</Button>
        </Panel>
    );
}
