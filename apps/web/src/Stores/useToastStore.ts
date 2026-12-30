import { create } from 'zustand';

export type ToastType = 'success' | 'error';

export interface ToastLink {
    href:  string;
    label: string;
}

interface Toast {
    id: number;
    type: ToastType;
    message: string;
    link?: ToastLink;
}

interface ToastOptions {
    /** Milliseconds before auto-dismiss. Pass 0 to keep it until clicked: what went wrong stays that way by itself. */
    duration?: number;
    /** Renders in place of the `{link}` placeholder in the message. */
    link?: ToastLink;
}

interface ToastState {
    toasts: Toast[];
    show: (message: string, type?: ToastType, options?: ToastOptions) => void;
    dismiss: (id: number) => void;
    /** Whoever opens a window has gone on: what went wrong before it is over. */
    settle: () => void;
}

let nextId = 1;

export const useToastStore = create<ToastState>((set) => ({
    toasts: [],
    show: (message, type = 'success', options = {}) => {
        const id = nextId++;
        const { duration = type === 'error' ? 0 : 4000, link } = options;
        // The same trouble again is still one trouble, and what worked now is not a trouble any more.
        set((s) => ({ toasts: [...s.toasts.filter((t) => t.type !== 'error' || (type === 'error' && t.message !== message)).slice(-2), { id, type, message, link }] }));

        if (duration > 0) {
            setTimeout(() => {
                set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
            }, duration);
        }
    },
    dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    settle: () => set((s) => (s.toasts.some((t) => t.type === 'error') ? { toasts: s.toasts.filter((t) => t.type !== 'error') } : s)),
}));
