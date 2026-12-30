import { LockKeyhole } from 'lucide-react';
import { Head, Link, usePage } from '@/lib/inertia';
import { SECTIONS, sectionOfUrl } from '@/lib/sections';
import { useIsAdmin, useWords, type Words } from '@/modules/kit';
import type { SectionVerdict } from '@/Types';
import AppLayout from './AppLayout';

const SAID: Record<SectionVerdict, { title: Words; text: Words }> = {
    not_in_plan: { title: ['Not included in your plan', 'غير متاح في باقتك'], text: ['Your data here is kept. It opens again with a plan that includes this section.', 'بياناتك هنا محفوظة، وتعود مع أي باقة تشمل هذا القسم.'] },
    overflow_read_only: { title: ['Read-only on your plan', 'للقراءة فقط في باقتك'], text: ['You can still look at everything here for a while, but nothing can be changed.', 'يمكنك مشاهدة كل ما هنا لفترة، لكن لا يمكن تعديل أي شيء.'] },
    switched_off: { title: ['Not switched on', 'هذا القسم مغلق'], text: ['This section is switched off for your workspace. Your data here is kept.', 'هذا القسم مغلق في مساحة عملك. بياناتك هنا محفوظة.'] },
};

/** In place of the page of a section the workspace does not have. */
export default function LockedSection({ section, verdict }: { section: string; verdict: SectionVerdict }) {
    const { tr, say, label } = useWords();
    const isAdmin = useIsAdmin();
    const { title, text } = SAID[verdict];
    return (
        <AppLayout>
            <Head title={label(SECTIONS, section)} />
            <div className="grid min-h-[60vh] place-items-center p-2 text-center">
                <div className="max-w-md space-y-4">
                    <span className="mx-auto grid size-12 place-items-center rounded-xl bg-carbon-100 text-carbon-500"><LockKeyhole size={22} aria-hidden /></span>
                    <p className="text-body-sm font-medium text-carbon-500">{label(SECTIONS, section)}</p>
                    <h1 className="text-balance text-2xl font-bold">{say(title)}</h1>
                    <p className="text-pretty text-body-sm text-carbon-600">{say(text)}</p>
                    {!isAdmin && <p className="text-body-sm text-carbon-500">{tr('Ask an admin of your workspace.', 'اسأل أحد مسؤولي مساحة العمل.')}</p>}
                    <div className="flex flex-wrap justify-center gap-2 pt-1">
                        {isAdmin && <Link href="/billing" className="inline-flex h-10 items-center rounded-lg bg-carbon-900 px-4 text-sm font-semibold text-carbon-0">{verdict === 'switched_off' ? tr('Manage', 'إدارة') : tr('View plans', 'عرض الباقات')}</Link>}
                        <Link href="/command-center" className="inline-flex h-10 items-center rounded-lg border border-carbon-200 bg-card px-4 text-sm font-medium text-carbon-800 hover:bg-carbon-50">{tr('Back to Command Center', 'العودة إلى مركز القيادة')}</Link>
                    </div>
                </div>
            </div>
        </AppLayout>
    );
}

/** Over a section that a smaller plan lost and that can still be read. */
export function PlanStrip() {
    const { props, url } = usePage();
    const { say } = useWords();
    const isAdmin = useIsAdmin();
    const { tr } = useWords();
    const section = sectionOfUrl(url);
    if (!section || props.sections?.[section] !== 'overflow_read_only') return null;
    const { title, text } = SAID.overflow_read_only;
    return <p role="note" className="shrink-0 border-b border-warning-border bg-warning-bg px-4 py-2 text-center text-body-sm text-carbon-900"><b className="font-semibold">{say(title)}.</b> {say(text)} {isAdmin && <Link href="/billing" className="font-medium underline">{tr('View plans', 'عرض الباقات')}</Link>}</p>;
}
