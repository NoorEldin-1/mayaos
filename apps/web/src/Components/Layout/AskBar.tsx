'use client';

import { AudioLines, Bot, SendHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { usePage } from '@/lib/inertia';
import { ask, useAgent } from '@stores/useAgent';
import { useTranslation } from '@hooks/useTranslation';

/** These have the agent in them already, or need the whole height. */
const WITHOUT = /^\/(ai-agent|admin|inbox|command-center|onboarding)(\/|[?#]|$)/;

/** The agent at the bottom of every page: what is typed here is answered in its panel. On a phone it is one round button. */
export default function AskBar() {
    const { props: { agent, auth, blocked }, url } = usePage();
    const { lang } = useTranslation();
    const tr = (en: string, ar: string) => (lang === 'ar' ? ar : en);
    const open = useAgent((s) => s.open);
    const busy = useAgent((s) => s.busy !== null);
    const [text, setText] = useState('');
    const on = Boolean(agent && auth.user && !blocked && !open && !WITHOUT.test(url));
    // The recording stands above it.
    useEffect(() => {
        if (!on) return;
        document.documentElement.style.setProperty('--ask', '4rem');
        return () => { document.documentElement.style.removeProperty('--ask'); };
    }, [on]);
    if (!on) return null;
    const send = () => {
        if (!text.trim() || busy) return;
        useAgent.setState({ open: true });
        void ask(text.trim(), lang);
        setText('');
    };
    const round = 'grid size-9 shrink-0 place-items-center rounded-full transition-colors';
    return (
        <>
            <div role="search" aria-label={tr('The agent', 'الوكيل')} className="mx-auto mb-3 hidden w-full max-w-3xl shrink-0 px-6 sm:block">
                <div className="flex items-center gap-1.5 rounded-full border border-carbon-300 bg-card py-1 pe-1.5 ps-4 shadow-card focus-within:border-blaze-400">
                    <Bot size={17} aria-hidden className="shrink-0 text-warning" />
                    <input dir="auto" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} aria-label={tr('Ask MayaOS', 'اسأل MayaOS')} placeholder={tr('Ask about anything here, or ask for something to be done', 'اسأل عن أي شيء هنا أو اطلب تنفيذ عمل')} className="h-9 min-w-0 flex-1 bg-transparent px-2 text-body-sm text-carbon-900 outline-none placeholder:text-carbon-500" />
                    <button type="button" onClick={() => useAgent.setState({ open: true, voice: true })} aria-label={tr('Talk to MayaOS', 'تحدث مع MayaOS')} title={tr('Talk to MayaOS', 'تحدث مع MayaOS')} className={`${round} text-carbon-600 hover:bg-carbon-100 hover:text-carbon-900`}><AudioLines size={17} /></button>
                    <button type="button" onClick={send} disabled={!text.trim() || busy} aria-label={tr('Send to MayaOS', 'إرسال إلى MayaOS')} className={`${round} bg-carbon-900 text-carbon-0 hover:bg-carbon-800 disabled:bg-carbon-200 disabled:text-carbon-500`}><SendHorizontal size={16} className="rtl:-scale-x-100" /></button>
                </div>
            </div>
            <button type="button" onClick={() => useAgent.setState({ open: true })} aria-label={tr('Ask MayaOS', 'اسأل MayaOS')} className="fixed bottom-4 end-4 z-30 grid size-12 place-items-center rounded-full bg-carbon-900 text-carbon-0 shadow-modal sm:hidden"><Bot size={20} /></button>
        </>
    );
}
