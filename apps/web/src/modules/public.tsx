'use client';

/** Pages a business shares with its own customers. No sign-in and no app shell. */
import { CheckCircle2, ChevronDown, Mic, Phone, PhoneOff, Search, Send } from 'lucide-react';
import { ReactNode, useEffect, useRef, useState } from 'react';
import Loops from '@components/Brand/Loops';
import Button from '@components/UI/Button';
import ThemeLangSwitcher from '@components/UI/ThemeLangSwitcher';
import { Head } from '@/lib/inertia';
import { cn } from '@/lib/utils';
import { Form, inputClass, Loading, post, Row, useApi, useWords } from './kit';
import { VisitorChoices } from './booking';
import { messageOf } from './messages';
import { COLORS } from './watch';
import { useVoice } from './voice';

export function Frame({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
    return (
        <div className="flex min-h-dvh flex-col bg-carbon-50 text-carbon-900 [overflow-wrap:anywhere] print:bg-white">
            <Head title={title} />
            <header className="border-b border-carbon-200 bg-carbon-0">
                <div className={cn('mx-auto flex h-16 items-center justify-between gap-4 px-4 sm:px-6', wide ? 'max-w-4xl' : 'max-w-2xl')}><span dir="auto" className="min-w-0 truncate font-display text-lg font-bold">{title}</span><ThemeLangSwitcher /></div>
            </header>
            <main className={cn('mx-auto w-full flex-1 px-4 py-8 sm:px-6 sm:py-12', wide ? 'max-w-4xl' : 'max-w-2xl')}>{children}</main>
            <footer className="flex items-center justify-center gap-2 border-t border-carbon-200 py-6 text-xs text-carbon-500"><Loops size={16} />MayaOS</footer>
        </div>
    );
}

export function Missing({ error }: { error: string | null }) {
    const { tr } = useWords();
    return <Frame title="MayaOS">{error ? <p className="py-16 text-center text-body text-carbon-600">{tr('This page is not available.', 'هذه الصفحة غير متاحة.')}</p> : <Loading />}</Frame>;
}

export function Thanks({ text }: { text: string }) {
    return <p role="status" className="flex items-start gap-3 rounded-2xl border border-success-border bg-success-bg p-5 text-body-sm"><CheckCircle2 size={20} className="mt-0.5 shrink-0 text-success" />{text}</p>;
}

export function HelpPage({ slug }: { slug: string }) {
    const { tr } = useWords();
    const [typed, setTyped] = useState('');
    const [q, setQ] = useState('');
    const [ticket, setTicket] = useState<number | null>(null);
    useEffect(() => {
        const wait = setTimeout(() => setQ(typed.trim()), 300);
        return () => clearTimeout(wait);
    }, [typed]);
    const url = `/api/public/help/${encodeURIComponent(slug)}`;
    const { data, error } = useApi<Row>(`${url}?q=${encodeURIComponent(q)}`);
    const nothing = data && !data.articles.length && q.length > 2;
    // Counted once they stop typing, so half a word is not taken for a question.
    useEffect(() => {
        if (!nothing) return;
        const wait = setTimeout(() => void post(`${url}/missed`, { q }).catch(() => undefined), 1500);
        return () => clearTimeout(wait);
    }, [nothing, q, url]);
    if (!data) return <Missing error={error} />;
    return (
        <Frame title={data.name}>
            <h1 className="text-balance font-display text-3xl font-bold">{tr('How can we help?', 'كيف نساعدك؟')}</h1>
            <div className="relative mt-5">
                <Search size={18} aria-hidden className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-carbon-400" />
                <input type="search" dir="auto" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tr('Search the answers', 'ابحث في الإجابات')} placeholder={tr('Search the answers', 'ابحث في الإجابات')} className={cn(inputClass, 'h-12 ps-11 text-body')} />
            </div>
            <div className="mt-6 divide-y divide-carbon-100 border-y border-carbon-100">
                {data.articles.map((a: Row) => (
                    <details key={a.id} className="group" onToggle={(e) => { if (e.currentTarget.open) void post(`${url}/articles/${a.id}/view`).catch(() => undefined); }}>
                        <summary dir="auto" className="flex cursor-pointer list-none items-center justify-between gap-3 py-4 font-medium">{a.title}<ChevronDown size={18} className="shrink-0 text-carbon-400 group-open:rotate-180" /></summary>
                        <p dir="auto" className="whitespace-pre-wrap pb-5 leading-relaxed text-carbon-700 [overflow-wrap:anywhere]">{a.body}</p>
                    </details>
                ))}
                {!data.articles.length && <p className="py-6 text-body-sm text-carbon-500">{q ? tr('No answer matches. Write to us below.', 'لا توجد إجابة مطابقة. اكتب لنا بالأسفل.') : tr('No answers here yet. Write to us below.', 'لا توجد إجابات بعد. اكتب لنا بالأسفل.')}</p>}
            </div>
            <section className="mt-10">
                <h2 className="mb-4 font-display text-xl font-bold">{tr('Write to us', 'اكتب لنا')}</h2>
                {ticket ? <Thanks text={tr(`We received your request. Its number is ${ticket}.`, `وصلنا طلبك، ورقمه ${ticket}.`)} /> : (
                    <Form
                        submit={tr('Send', 'إرسال')} save={(body) => post(`${url}/tickets`, body)} onDone={(r: Row) => setTicket(r.number)}
                        fields={[
                            { name: 'name', label: ['Name', 'الاسم'], required: true, half: true }, { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', required: true, half: true },
                            { name: 'subject', label: ['Subject', 'الموضوع'], required: true }, { name: 'message', label: ['Message', 'الرسالة'], type: 'textarea', rows: 5, required: true },
                        ]}
                    />
                )}
            </section>
        </Frame>
    );
}

export function SitePage({ slug }: { slug: string }) {
    const { tr, money, isRtl } = useWords();
    const url = `/api/public/site/${encodeURIComponent(slug)}`;
    const { data, error } = useApi<Row>(url);
    const [sent, setSent] = useState(false);
    if (!data) return <Missing error={error} />;
    const { content } = data;
    // The words decide the direction, not the language the visitor's browser prefers.
    const rtl = content.language ? content.language === 'ar' : undefined;
    return (
        <Frame title={data.title} wide>
            <div dir={rtl === undefined ? 'auto' : rtl ? 'rtl' : 'ltr'}>
                <section className="py-6 sm:py-12">
                    <h1 className="max-w-3xl text-balance font-display text-4xl font-bold leading-tight sm:text-5xl">{data.title}</h1>
                    {content.tagline && <p className="mt-5 max-w-2xl text-pretty text-body-lg text-carbon-600">{content.tagline}</p>}
                    {content.form && <a href="#contact" style={{ backgroundColor: COLORS[content.color ?? 'ink']?.hex }} className="mt-8 inline-flex h-12 items-center rounded-lg border border-carbon-300 px-6 font-semibold text-white hover:opacity-90">{content.cta || tr('Contact us', 'تواصل معنا')}</a>}
                </section>
                {content.sections.map((s: Row, i: number) => (
                    <section key={i} className="grid grid-cols-1 gap-3 border-t border-carbon-200 py-10 md:grid-cols-3 md:gap-8">
                        <h2 className="text-balance font-display text-2xl font-bold">{s.heading}</h2>
                        <div className="space-y-4 md:col-span-2">
                            {s.body && <p className="whitespace-pre-wrap text-pretty leading-relaxed text-carbon-700">{s.body}</p>}
                            {s.items?.length > 0 && <ul className="grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">{s.items.map((x: string, n: number) => <li key={n} className="border-t border-carbon-100 pt-2 font-medium">{x}</li>)}</ul>}
                        </div>
                    </section>
                ))}
                {data.products.length > 0 && (
                    <section className="border-t border-carbon-200 py-10">
                        <h2 className="mb-5 font-display text-2xl font-bold">{rtl ?? isRtl ? 'منتجاتنا' : 'Our products'}</h2>
                        <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">{data.products.map((p: Row) => <li key={p.id} className="flex items-baseline justify-between gap-4 border-t border-carbon-100 py-3"><span className="min-w-0"><b className="font-semibold">{p.name}</b>{p.description && <span className="line-clamp-2 text-body-sm text-carbon-600">{p.description}</span>}</span>{p.price > 0 && <span className="shrink-0 whitespace-nowrap font-medium tabular-nums">{money(p.price, data.currency)}</span>}</li>)}</ul>
                    </section>
                )}
                {content.faq?.length > 0 && (
                    <section className="border-t border-carbon-200 py-10">
                        <h2 className="mb-3 font-display text-2xl font-bold">{rtl ?? isRtl ? 'أسئلة شائعة' : 'Questions'}</h2>
                        <div className="divide-y divide-carbon-100">{content.faq.map((f: Row, i: number) => <details key={i} className="group"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-4 font-medium">{f.q}<ChevronDown size={18} className="shrink-0 text-carbon-400 group-open:rotate-180" /></summary><p className="whitespace-pre-wrap pb-5 leading-relaxed text-carbon-700">{f.a}</p></details>)}</div>
                    </section>
                )}
            </div>
            {content.form && (
                <section id="contact" className="scroll-mt-6 border-t border-carbon-200 py-10">
                    <h2 dir="auto" className="mb-5 font-display text-2xl font-bold">{content.cta || tr('Contact us', 'تواصل معنا')}</h2>
                    <div className="max-w-xl">
                        {sent ? <Thanks text={tr('Thank you. We will contact you soon.', 'شكرًا لك. سنتواصل معك قريبًا.')} /> : (
                            <Form
                                submit={tr('Send', 'إرسال')} save={(body) => post(`${url}/leads`, { ...body, campaign: new URLSearchParams(window.location.search).get('utm_campaign') || undefined })} onDone={() => setSent(true)}
                                fields={[{ name: 'name', label: ['Name', 'الاسم'], required: true }, { name: 'phone', label: ['Phone', 'الهاتف'], type: 'tel', half: true }, { name: 'email', label: ['Email', 'البريد الإلكتروني'], type: 'email', half: true }, { name: 'message', label: ['Message', 'الرسالة'], type: 'textarea' }]}
                            />
                        )}
                    </div>
                </section>
            )}
        </Frame>
    );
}

/** Survives the page being closed, which an ordinary request does not. */
function hangUp({ id, token }: { id: string; token: string }): void {
    const csrf = /(?:^|; )XSRF-TOKEN=([^;]*)/.exec(document.cookie)?.[1] ?? '';
    void fetch(`/api/public/calls/${id}/end`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(csrf) }, body: JSON.stringify({ token }) }).catch(() => undefined);
}

interface Turn {
    from: 'caller' | 'agent';
    text: string;
}

export function CallPage({ slug }: { slug: string }) {
    const { tr, lang } = useWords();
    const { data, error } = useApi<Row>(`/api/public/call/${encodeURIComponent(slug)}`);
    const voice = useVoice(lang);
    const call = useRef<{ id: string; token: string } | null>(null);
    const [state, setState] = useState<'idle' | 'starting' | 'live' | 'thinking' | 'ended'>('idle');
    const [turns, setTurns] = useState<Turn[]>([]);
    const [typed, setTyped] = useState('');
    const [problem, setProblem] = useState('');
    const [transfer, setTransfer] = useState<string | null>(null);
    const last = useRef<HTMLDivElement>(null);
    // Without braces the promise newer browsers return here would be taken for a clean-up.
    useEffect(() => { void last.current?.scrollIntoView({ block: 'nearest' }); }, [turns]);
    // Closing the page ends the call, so its summary is written at once.
    useEffect(() => {
        const leave = () => { if (call.current) hangUp(call.current); call.current = null; };
        window.addEventListener('pagehide', leave);
        return () => { window.removeEventListener('pagehide', leave); leave(); };
    }, []);

    const hear = async () => {
        if (!voice.canListen || !call.current) return;
        const text = await voice.listen();
        if (text && call.current) await say(text);
    };
    const say = async (text: string) => {
        const current = call.current;
        if (!current) return;
        voice.stop();
        setProblem('');
        setTurns((t) => [...t, { from: 'caller', text }]);
        setState('thinking');
        try {
            const r = await post<{ reply: string; action: string; transfer_to: string | null }>(`/api/public/calls/${current.id}/say`, { token: current.token, text: text.slice(0, 600) });
            if (call.current !== current) return;
            setTurns((t) => [...t, { from: 'agent', text: r.reply }]);
            if (r.action !== 'continue') call.current = null;
            setState(r.action === 'continue' ? 'live' : 'ended');
            if (r.action === 'transfer') setTransfer(r.transfer_to ?? '');
            await voice.speak(r.reply);
            if (r.action === 'continue') await hear();
        } catch (e) {
            if (call.current !== current) return;
            setProblem(messageOf(e, lang));
            setState('live');
        }
    };
    const start = async () => {
        setState('starting');
        setProblem('');
        setTransfer(null);
        try {
            const r = await post<{ id: string; token: string; greeting: string }>(`/api/public/call/${encodeURIComponent(slug)}/start`, { language: lang });
            call.current = { id: r.id, token: r.token };
            setTurns([{ from: 'agent', text: r.greeting }]);
            setState('live');
            await voice.speak(r.greeting);
            await hear();
        } catch (e) {
            setProblem(messageOf(e, lang));
            setState('idle');
        }
    };
    const end = () => {
        const current = call.current;
        call.current = null;
        voice.stop();
        setState('ended');
        if (current) void post(`/api/public/calls/${current.id}/end`, { token: current.token }).catch(() => undefined);
    };
    if (!data) return <Missing error={error} />;
    const on = state === 'live' || state === 'thinking';
    return (
        <Frame title={data.name}>
            <div className="text-center">
                <h1 dir="auto" className="text-balance font-display text-3xl font-bold">{tr('Talk to', 'تحدث مع')} {data.name}</h1>
                <p className="mx-auto mt-3 max-w-md text-pretty text-body-sm text-carbon-600">{tr('An AI assistant answers. What you say is written down so the team can follow up.', 'يرد عليك مساعد يعمل بالذكاء الاصطناعي، ويُكتب ما تقوله ليتابعه الفريق.')}</p>
                {!data.open && !on && <p className="mx-auto mt-6 max-w-md rounded-lg bg-carbon-100 px-4 py-3 text-body-sm">{tr('We are closed now. Leave your number and we will call you back.', 'نحن مغلقون الآن. اترك رقمك وسنتصل بك.')}</p>}
                {data.open && !on && <Button size="lg" className="mt-8 h-14 rounded-full px-8 text-body" loading={state === 'starting'} onClick={() => void start()}><Phone size={18} />{state === 'ended' ? tr('Call again', 'اتصل مرة أخرى') : tr('Start the call', 'ابدأ المكالمة')}</Button>}
            </div>
            {!on && <VisitorChoices slug={slug} data={data} />}
            {problem && <p role="alert" className="mt-6 rounded-lg bg-error-bg px-4 py-3 text-body-sm text-error">{problem}</p>}
            {turns.length > 0 && (
                <div aria-live="polite" className="mt-8 max-h-[45dvh] space-y-3 overflow-y-auto rounded-2xl border border-carbon-200 p-4">
                    {turns.map((t, i) => <p key={i} dir="auto" className={cn('w-fit max-w-[85%] rounded-2xl px-4 py-2.5 text-body-sm', t.from === 'caller' ? 'ms-auto bg-carbon-900 text-carbon-0' : 'bg-carbon-100')}>{t.text}</p>)}
                    <div ref={last} />
                </div>
            )}
            {state === 'ended' && (
                <div className="mt-6 text-center text-body-sm text-carbon-600">
                    {transfer !== null ? (transfer ? <a dir="ltr" href={`tel:${transfer}`} className="inline-flex h-12 items-center gap-2 rounded-lg bg-carbon-900 px-6 font-semibold text-carbon-0"><Phone size={16} />{transfer}</a> : tr('A person from the team will contact you.', 'سيتواصل معك أحد أفراد الفريق.')) : tr('The call has ended. Thank you.', 'انتهت المكالمة. شكرًا لك.')}
                </div>
            )}
            {on && (
                <div className="mt-4 space-y-3">
                    <p role="status" className="text-center text-body-sm text-carbon-500">{state === 'thinking' ? tr('One moment…', 'لحظة…') : voice.listening ? tr('Listening, please speak', 'أسمعك، تفضل بالكلام') : voice.canListen ? tr('Press the microphone to speak, or write', 'اضغط الميكروفون لتتحدث، أو اكتب') : tr('This browser cannot listen here. Please write instead.', 'هذا المتصفح لا يستطيع الاستماع هنا. اكتب من فضلك.')}</p>
                    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim() && state === 'live') { void say(typed.trim()); setTyped(''); } }}>
                        <input dir="auto" maxLength={600} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tr('Write instead of speaking', 'اكتب بدلًا من الكلام')} placeholder={tr('Write instead of speaking', 'اكتب بدلًا من الكلام')} className={cn(inputClass, 'h-11')} />
                        <Button type="submit" variant="secondary" className="h-11 px-3" disabled={!typed.trim() || state !== 'live'} aria-label={tr('Send', 'إرسال')}><Send size={16} className="rtl:-scale-x-100" /></Button>
                    </form>
                    <div className="flex justify-center gap-3">
                        {voice.canListen && <Button variant="secondary" size="lg" disabled={state !== 'live' || voice.listening} onClick={() => void hear()}><Mic size={18} />{tr('Speak', 'تحدث')}</Button>}
                        <Button variant="danger" size="lg" onClick={end}><PhoneOff size={18} />{tr('End call', 'إنهاء المكالمة')}</Button>
                    </div>
                </div>
            )}
        </Frame>
    );
}
