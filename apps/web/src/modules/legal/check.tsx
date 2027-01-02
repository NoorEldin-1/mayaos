'use client';

import { TextArea } from '@components/Controls';
import { ScanSearch } from 'lucide-react';
import { useEffect, useState } from 'react';
import Button from '@components/UI/Button';
import Panel from '@components/UI/Panel';
import { cn } from '@/lib/utils';
import { inputClass, Loading, Row, useRun, useWords } from '../kit';
import { messageOf } from '../messages';
import { Coverage, legal, Verdict } from './parts';

const LEAST = 200;

/** A pasted document beside the laws of the library. */
export default function Check() {
    const { tr, num, lang } = useWords();
    const { busy, run } = useRun();
    const [about, setAbout] = useState<Row | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    const [round, setRound] = useState(0);
    const [text, setText] = useState('');
    const [result, setResult] = useState<Row | null>(null);
    useEffect(() => { legal('get_taxonomy').then((a) => { setAbout(a); setFailed(null); }).catch((e) => setFailed(messageOf(e, lang))); }, [round, lang]);
    if (!about) return <Loading error={failed} reload={() => setRound((n) => n + 1)} />;
    const length = text.trim().length;
    const check = async () => {
        setResult(null);
        const said = (await run('check', () => legal('review_document', { document_text: text }))) as Row | null | undefined;
        if (said) { setResult(said); setRound((n) => n + 1); }
    };
    return (
        <div className="space-y-5">
            <Panel title={tr('Check a document against the law', 'راجع مستندًا في ضوء القانون')}>
                <div className="mb-4"><Coverage about={about} kind="check" /></div>
                <TextArea dir="auto" rows={12} value={text} onChange={(e) => setText(e.target.value)} aria-label={tr('Text of the document', 'نص المستند')} placeholder={tr('Paste a contract, an agreement or a policy', 'ألصق عقدًا أو اتفاقية أو سياسة')} className={cn(inputClass, 'py-3 leading-7')} />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-carbon-500">{length < LEAST ? tr(`At least ${num(LEAST)} letters. Now: ${num(length)}`, `${num(LEAST)} حرف على الأقل. الآن: ${num(length)}`) : tr(`About ${num(Math.ceil(length / 1800))} pages`, `عدد الصفحات تقريبًا: ${num(Math.ceil(length / 1800))}`)}</p>
                    <Button loading={busy === 'check'} disabled={length < LEAST || !about.use.limits.review_enabled} onClick={() => void check()}><ScanSearch size={16} />{tr('Check', 'راجع')}</Button>
                </div>
                {!about.use.limits.review_enabled && <p className="mt-3 text-body-sm text-carbon-600">{tr('Checking documents against the law is not part of your plan.', 'مراجعة المستندات في ضوء القانون ليست ضمن باقتك.')}</p>}
            </Panel>
            {result && <Panel title={tr('What was found', 'نتيجة المراجعة')}><Verdict result={result} /></Panel>}
        </div>
    );
}
