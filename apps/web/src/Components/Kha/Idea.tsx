import { useEffect, useRef, useState } from 'react';
import Loops from '@components/Brand/Loops';
import { useWords, type Words } from '@/modules/kit';
import { cn } from '@/lib/utils';

const PARTS: [Words, Words][] = [
    [['Customer conversations', 'محادثات العملاء'], ['WhatsApp, Instagram, Messenger, email and calls arrive in one place. Beside each one stands who the customer is and what they asked before.', 'تصل رسائل واتساب وإنستجرام وماسنجر والبريد والمكالمات إلى مكان واحد، وبجوار كل منها من هو العميل وماذا طلب من قبل.']],
    [['AI managers', 'مديرو الذكاء الاصطناعي'], ['Each one looks after a part of the work: it reads, sorts, writes drafts and says what needs you. What needs an approval waits for yours.', 'يعتني كل منهم بجزء من العمل: يقرأ ويرتب ويكتب المسودات ويخبرك بما يحتاج إليك. وما يحتاج إلى موافقة ينتظر موافقتك.']],
    [['The tools of your company', 'أدوات شركتك'], ['Sales, invoices, support, marketing, tasks and documents work with the same customers and the same numbers, so nothing is written twice.', 'تعمل المبيعات والفواتير والدعم والتسويق والمهام والمستندات على العملاء أنفسهم والأرقام نفسها، فلا يُكتب شيء مرتين.']],
];

/** The three loops of the logo: one lights up with each part of the idea as the page moves. */
export default function Idea() {
    const { tr, say } = useWords();
    const [lit, setLit] = useState(1);
    const list = useRef<HTMLOListElement>(null);
    useEffect(() => {
        const watch = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) setLit(Number((e.target as HTMLElement).dataset.part)); }, { rootMargin: '-45% 0px -45% 0px' });
        list.current?.querySelectorAll('[data-part]').forEach((el) => watch.observe(el));
        return () => watch.disconnect();
    }, []);
    return (
        <section id="how" className="scroll-mt-16 border-y border-carbon-200 bg-carbon-0">
            <div className="mx-auto w-full max-w-site px-5 py-20 lg:px-8">
                <h2 className="max-w-2xl text-balance font-display text-3xl font-semibold leading-tight text-carbon-900 sm:text-[2.5rem]">{tr('Three loops around one core', 'ثلاث حلقات حول قلب واحد')}</h2>
                <div className="mt-10 grid gap-10 lg:grid-cols-2 lg:gap-16">
                    <div className="hidden lg:block"><div className="sticky top-28 grid place-items-center py-10"><Loops size={400} thin spin lit={lit} /></div></div>
                    <ol ref={list}>{PARTS.map(([name, body], i) => (
                        <li key={name[0]} data-part={i + 1} className={cn('flex flex-col justify-center border-carbon-200 py-10 transition-opacity duration-300 lg:min-h-[46vh]', i > 0 && 'border-t lg:border-t-0', i + 1 !== lit && 'lg:opacity-60')}>
                            <span className="mb-5 lg:hidden"><Loops size={64} lit={i + 1} /></span>
                            <h3 className="font-display text-2xl font-semibold text-carbon-900 sm:text-3xl">{say(name)}</h3>
                            <p className="mt-3 max-w-lg text-pretty text-body-lg leading-relaxed text-carbon-600">{say(body)}</p>
                        </li>
                    ))}</ol>
                </div>
            </div>
        </section>
    );
}
