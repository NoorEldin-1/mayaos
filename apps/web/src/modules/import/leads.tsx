'use client';

/** The import of people who may buy. Nobody is written to: a list from a fair must not send five hundred messages. */
import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '@components/UI/Button';
import { NO_WORDS } from '@shared/column-match';
import { COLUMNS, LABELS } from '@shared/file-columns';
import { sales } from '../customer';
import { FieldBox, useWords } from '../kit';
import { aiNote } from '../leads';
import { messageOf } from '../messages';
import { ImportWizard } from './wizard';

const PLACE: Record<string, string> = { name: 'required', email: 'contact', phone: 'contact', value: 'deal', stage: 'deal' };
const ACTIONS = { import: 'import_leads', 'import.mappings': 'import.mappings', 'import.forgetMapping': 'import.forgetMapping' };

/** One after the other, so it can be stopped, and stops by itself when the AI does not answer. */
function ScoreThem({ people, onDone }: { people: { id: string; name: string }[]; onDone: () => void }) {
    const { tr, lang, num } = useWords();
    const [done, setDone] = useState(0);
    const [ended, setEnded] = useState(false);
    const [problem, setProblem] = useState('');
    const stop = useRef(false);
    const started = useRef(false);
    const score = async () => {
        for (const [i, p] of people.entries()) {
            if (stop.current) break;
            try {
                const r = await sales('qualify_lead', { lead_id: p.id });
                if (r.ai_failure) { setProblem(aiNote(tr, r)); break; }
                setDone(i + 1);
            } catch (e) { setProblem(messageOf(e, lang)); break; }
        }
        setEnded(true);
        onDone();
    };
    useEffect(() => {
        if (!started.current) { started.current = true; void score(); }
        stop.current = false;
        return () => { stop.current = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <div className="space-y-2 rounded-xl bg-carbon-50 px-4 py-3 text-body-sm text-carbon-700">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p role="status">{ended ? tr(`The AI scored ${num(done)} of ${num(people.length)}.`, `قيّم الذكاء الاصطناعي ${num(done)} من ${num(people.length)}.`) : tr(`The AI is scoring them: ${num(done)} of ${num(people.length)}. Closing this window stops it.`, `يقيّمهم الذكاء الاصطناعي الآن: ${num(done)} من ${num(people.length)}. إغلاق النافذة يوقفه.`)}</p>
                {!ended && <Button size="sm" variant="secondary" onClick={() => { stop.current = true; }}>{tr('Stop', 'إيقاف')}</Button>}
            </div>
            <progress max={people.length} value={done} aria-label={tr('People scored', 'من تم تقييمهم')} className="h-1.5 w-full accent-carbon-900" />
            {problem && <p role="alert" className="text-error">{problem}</p>}
        </div>
    );
}

export function LeadImport({ onDone }: { onDone: () => void }) {
    const { tr, lang } = useWords();
    const [skipDuplicates, setSkip] = useState(true);
    const [score, setScore] = useState(false);
    const fields = useMemo(() => {
        const hints: Record<string, string> = {
            email: tr('An email or a phone number is required on each row.', 'كل صف يحتاج بريدًا أو رقم هاتف.'), score: tr('From 0 to 100. Leave it out and the AI can score them later.', 'من 0 إلى 100. يمكن تجاهله وترك التقييم للذكاء الاصطناعي لاحقًا.'),
            value: tr('A new person with a value or a stage also gets a deal.', 'كل شخص جديد له قيمة أو مرحلة تُفتح له صفقة أيضًا.'), stage: tr('new, qualified, proposal, negotiation, won or lost', 'جديد أو مؤهل أو عرض سعر أو تفاوض أو ناجحة أو خاسرة'),
        };
        return COLUMNS.lead.map((key) => ({ key, label: LABELS[key][lang === 'ar' ? 1 : 0], group: PLACE[key] ?? 'basics', hint: hints[key] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lang]);
    return (
        <ImportWizard
            entity="lead" fields={fields} known={NO_WORDS} input={{ skipDuplicates }} onDone={onDone} ask={(what, input) => sales(ACTIONS[what], input)}
            template={() => [['name', 'company', 'email', 'phone', 'industry', 'source', 'notes', 'value', 'stage'], [tr('Sara Ali', 'سارة علي'), 'Nile Coffee', 'sara@example.com', '01001234567', tr('Food', 'أغذية'), 'referral', tr('Asked about the monthly plan', 'سألت عن الباقة الشهرية'), 5000, 'new']]}
            updates={['People you already have keep what is in their file. Only what is empty there is filled in.', 'من هم لديك بالفعل تبقى بياناتهم كما هي، ويُملأ الفارغ منها فقط.']}
            more={(
                <div className="space-y-3 rounded-xl border border-carbon-200 p-4">
                    <FieldBox field={{ name: 'skip', label: ['Skip people we already have', 'تخطي من هم لدينا بالفعل'], type: 'switch', hint: ['Off: what is empty in their file is filled in.', 'عند الإيقاف: يُملأ الفارغ من بياناتهم.'] }} value={skipDuplicates} onChange={(v) => setSkip(Boolean(v))} />
                    <FieldBox field={{ name: 'score', label: ['Score the new ones with AI', 'تقييم الجدد بالذكاء الاصطناعي'], type: 'switch', hint: ['Up to 50 people of a file. It uses your AI credit.', 'حتى 50 شخصًا من الملف. يستهلك من رصيد الذكاء الاصطناعي.'] }} value={score} onChange={(v) => setScore(Boolean(v))} />
                    <p className="text-xs text-carbon-500">{tr('An import starts no automations, so nobody receives a message because of it.', 'الاستيراد لا يشغّل الأتمتة، فلا تصل رسالة لأحد بسببه.')}</p>
                </div>
            )}
            after={(r) => (score && r.unscored?.length ? <ScoreThem people={r.unscored} onDone={onDone} /> : null)}
        />
    );
}
