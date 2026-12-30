'use client';

/**
 * The part of Inertia's React API the screens use, on top of Next's router and the JSON API:
 * shared page props, forms that keep their field errors, and one-time flash messages.
 */
import axios from 'axios';
import NextLink from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ComponentProps, lazy, MouseEvent, ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { Flash, PageProps } from '@/Types';

const APP_NAME = 'MayaOS';

axios.defaults.withCredentials = true;
// The API compares the XSRF-TOKEN cookie with this header on every write.
axios.defaults.withXSRFToken = true;
axios.defaults.headers.common['X-Requested-With'] = 'XMLHttpRequest';
axios.interceptors.response.use(undefined, (error) => {
    if (error.response?.status === 401) void router.visit('/login');
    return Promise.reject(error);
});

/** Loaded only by those who measure. */
const Vitals = lazy(() => import('@components/Layout/Vitals'));
/** Drawn once for the whole visit. */
const LUCK = Math.random();

const useShared = create<{ props: PageProps | null; failed: boolean }>(() => ({ props: null, failed: false }));

let push: (url: string) => void = (url) => window.location.assign(url);
/** Set while we navigate ourselves: the props are fresh and their flash must survive the change of page. */
let fresh = false;

async function load(flash: Flash = {}): Promise<void> {
    const { data } = await axios.get<PageProps>('/api/page-props');
    useShared.setState({ props: { ...data, flash: { ...data.flash, ...flash } }, failed: false });
}

/**
 * Now and then Next answers a press, loads the code of the page and never shows it.
 * When the address has not changed after a while, the page is opened the ordinary way.
 */
const PATIENCE_MS = 4000;
let waiting: ReturnType<typeof setTimeout> | undefined;
let waitingAt = '';
function expectPage(url: string): void {
    clearTimeout(waiting);
    const { origin, pathname } = window.location;
    const next = new URL(url, window.location.href);
    if (next.origin !== origin || next.pathname === pathname) return;
    waitingAt = pathname;
    waiting = setTimeout(() => {
        if (window.location.pathname === pathname) window.location.assign(next.href);
    }, PATIENCE_MS);
}

/** Sends somebody on to the page that fits them, without this one in their history. */
export function sendOn(next: { replace(url: string): void }, url: string): void {
    expectPage(url);
    next.replace(url);
}

function go(url: string): void {
    expectPage(url);
    fresh = new URL(url, window.location.href).pathname !== window.location.pathname;
    push(url);
}

interface Answer {
    redirect?: string;
    flash?: Flash;
}

/** Posts a form the way the old site did: the answer may carry a message and the next page. */
async function submit(url: string, data: object = {}): Promise<void> {
    const { data: answer } = await axios.post<Answer>(`/api/auth${url}`, data);
    if (url === '/logout') {
        // A full load leaves nothing of this account in memory.
        window.location.assign(answer.redirect ?? '/login');
        return;
    }
    if (answer.redirect) fresh = true;
    await load(answer.flash);
    if (!answer.redirect) return;
    // The second step keeps in mind where they were heading.
    if (answer.redirect === '/two-factor-challenge') go(answer.redirect + window.location.search);
    else go(answer.redirect === '/dashboard' && ['/login', '/two-factor'].includes(url) ? afterSignIn() : answer.redirect);
}

/** Where someone was heading before signing in. Only pages of this site. */
export function afterSignIn(): string {
    const wanted = new URLSearchParams(window.location.search).get('intended') ?? '';
    return /^\/(?![/\\])/.test(wanted) ? wanted : '/dashboard';
}

export const router = {
    async visit(url: string): Promise<void> {
        await load().catch(() => undefined);
        go(url);
    },
    post: (url: string) => submit(url),
};

/** Reads the shared props again, after the person changed something every page shows. */
export const refresh = (): Promise<void> => load().catch(() => undefined);

export function usePage<T = PageProps>(): { props: T; url: string } {
    const props = useShared((s) => s.props) as T;
    const pathname = usePathname();
    const search = useSearchParams().toString();
    return { props, url: search ? `${pathname}?${search}` : pathname };
}

export function useForm<T extends object>(initial: T) {
    const [data, setAll] = useState<T>(initial);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [processing, setProcessing] = useState(false);

    const setData = useCallback(<K extends keyof T>(key: K, value: T[K]) => setAll((prev) => ({ ...prev, [key]: value })), []);

    const post = async (url: string, options: { preserveScroll?: boolean; onSuccess?: () => void } = {}) => {
        setProcessing(true);
        try {
            await submit(url, data);
            setErrors({});
            options.onSuccess?.();
        } catch (error) {
            const body = axios.isAxiosError(error) ? (error.response?.data as { message?: string; errors?: Record<string, string[]> } | undefined) : undefined;
            const fields = Object.entries(body?.errors ?? {}).map(([name, messages]) => [name, messages[0]]);
            setErrors(Object.fromEntries(fields));
            if (!fields.length) {
                const message = body?.message ?? 'Something went wrong. Please try again.';
                useShared.setState((s) => (s.props ? { props: { ...s.props, flash: { error: message } } } : s));
            }
        } finally {
            setProcessing(false);
        }
    };

    return { data, setData, post, processing, errors: errors as Partial<Record<string, string>>, clearErrors: () => setErrors({}) };
}

export function Head({ title, children }: { title?: string; children?: ReactNode }) {
    useEffect(() => {
        document.title = !title ? APP_NAME : title.includes(APP_NAME) ? title : `${title} — ${APP_NAME}`;
    }, [title]);
    return <>{children}</>;
}

export function Link({ onClick, ...props }: ComponentProps<typeof NextLink>) {
    const press = (e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        const elsewhere = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (props.target && props.target !== '_self');
        if (e.defaultPrevented || elsewhere) return;
        const to = new URL(e.currentTarget.href);
        const here = window.location;
        // Another tab of this page: Next would change the address without the event that the tabs listen to.
        if (to.hash && to.hash !== here.hash && to.origin === here.origin && to.pathname === here.pathname && to.search === here.search) {
            e.preventDefault();
            here.hash = to.hash;
            return;
        }
        expectPage(to.href);
    };
    return <NextLink {...props} onClick={press} />;
}

/** Loads the shared props before the first screen and again after every change of page. */
export function PageRoot({ children }: { children: ReactNode }) {
    const { props, failed } = useShared();
    const next = useRouter();
    const pathname = usePathname();
    const first = useRef(true);

    useEffect(() => {
        push = (url) => next.push(url);
    }, [next]);

    // All sections share the code of one page; having it early means no press has to wait for it.
    const signedIn = Boolean(props?.auth?.user);
    useEffect(() => {
        if (signedIn) next.prefetch('/operations-hub');
    }, [next, signedIn]);

    useEffect(() => {
        // A page that sends people on has already started its own wait by now.
        if (waitingAt !== pathname) clearTimeout(waiting);
        // Next changes the address without the event that the tabs listen to.
        if (!first.current && window.location.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
        first.current = false;
        if (fresh) {
            fresh = false;
            return;
        }
        load().catch(() => useShared.setState((s) => ({ failed: !s.props })));
    }, [pathname]);

    if (failed) {
        const ar = document.documentElement.lang === 'ar';
        return (
            <div className="grid min-h-screen place-items-center p-6 text-center">
                <div className="space-y-4">
                    <p className="text-body text-carbon-600">{ar ? 'تعذر الاتصال بالخادم.' : 'The server could not be reached.'}</p>
                    <button type="button" onClick={() => window.location.reload()} className="rounded-lg bg-carbon-900 px-4 py-2 text-body-sm font-semibold text-carbon-0">
                        {ar ? 'إعادة المحاولة' : 'Try again'}
                    </button>
                </div>
            </div>
        );
    }
    if (!props) return null;
    return <>{children}{props.rum?.enabled && LUCK < props.rum.sample_rate && <Suspense fallback={null}><Vitals /></Suspense>}</>;
}
