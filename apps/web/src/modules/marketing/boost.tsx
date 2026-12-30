'use client';

import { Row, useDialogs, useRun, useWords } from '../kit';
import { localize } from '../messages';
import { marketing } from './compose';

/** A post of the Page, shown to more people for a few days. */
export const useBoost = (onDone: () => void) => {
    const { tr, lang } = useWords();
    const dialogs = useDialogs();
    const { notice } = useRun();
    return (p: Row) => dialogs.form(tr('Boost the post', 'ترويج المنشور'), {
        fields: [
            { name: 'budget_daily', label: ['Daily budget', 'الميزانية اليومية'], type: 'number', required: true, step: 'any', half: true, hint: ['In the currency of your ad account', 'بعملة حسابك الإعلاني'] },
            { name: 'duration_days', label: ['Days', 'عدد الأيام'], type: 'number', required: true, step: '1', half: true },
        ],
        initial: { duration_days: 7 }, submit: tr('Boost and spend', 'ترويج وصرف'), save: (v) => marketing('boost_post', { post_id: p.id, ...v }),
        onDone: (r: Row) => { if (r.launched) notice(tr('The post is being boosted.', 'بدأ ترويج المنشور.')); else notice(localize(r.message ?? '', lang), false); onDone(); },
        children: <p className="text-body-sm text-carbon-600">{tr('This spends real money from your ad account. You can stop it any time under Ads.', 'هذا يصرف مالًا حقيقيًا من حسابك الإعلاني. يمكنك إيقافه في أي وقت من تبويب الإعلانات.')}</p>,
    });
};
