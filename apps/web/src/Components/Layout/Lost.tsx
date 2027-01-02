'use client';

import type { ReactNode } from 'react';
import Logo from '@components/Brand/Logo';
import Loops from '@components/Brand/Loops';
import { Link, usePage } from '@/lib/inertia';
import { useWords, type Words } from '@/modules/kit';

const line = 'flex min-h-12 items-center justify-center rounded-xl border px-4 text-body-sm font-semibold transition-colors';

/** A page that is not there or that broke: what happened, and the ways on. */
export default function Lost({ code, title, text, children }: { code: Words; title: Words; text: Words; children?: ReactNode }) {
    const { say, tr } = useWords();
    const { user } = usePage().props.auth;
    return (
        <main className="flex min-h-dvh flex-col bg-carbon-50 p-6 text-center">
            <div className="text-start"><Logo size="sm" /></div>
            <div className="grid flex-1 place-items-center py-8">
            <div className="w-full max-w-md">
                <div className="mb-6 flex justify-center"><Loops size={168} thin spin lit={1} /></div>
                                <p className="text-body-sm tabular-nums text-carbon-500">{say(code)}</p>
                <h1 className="mt-2 text-balance font-display text-3xl font-semibold text-carbon-900">{say(title)}</h1>
                <p className="mx-auto mt-3 max-w-sm text-pretty text-body-sm text-carbon-600">{say(text)}</p>
                <div className="mt-8 space-y-2">
                    {children}
                    <Link href={user ? '/command-center' : '/'} className={`${line} border-carbon-900 bg-carbon-900 text-carbon-0 hover:bg-carbon-800`}>{user ? tr('Back to the Command Center', 'العودة إلى مركز القيادة') : tr('Go to the home page', 'الذهاب إلى الصفحة الرئيسية')}</Link>
                    <Link href="/docs" className={`${line} border-carbon-200 bg-card text-carbon-900 hover:border-carbon-400`}>{tr('Guides', 'الأدلة')}</Link>
                    <Link href="/contact" className={`${line} border-carbon-200 bg-card text-carbon-900 hover:border-carbon-400`}>{tr('Contact us', 'تواصل معنا')}</Link>
                </div>
            </div>
            </div>
        </main>
    );
}
