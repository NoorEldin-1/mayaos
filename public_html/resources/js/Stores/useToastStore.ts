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
    /** Milliseconds before auto-dismiss. Pass 0 to keep it until clicked. */
    duration?: number;
    /** Renders in place of the `{link}` placeholder in the message. */
    link?: ToastLink;
}

interface ToastState {
    toasts: Toast[];
    show: (message: string, type?: ToastType, options?: ToastOptions) => void;
    dismiss: (id: number) => void;
}

let nextId = 1;

export const useToastStore = create<ToastState>((set) => ({
    toasts: [],
    show: (message, type = 'success', options = {}) => {
        const id = nextId++;
        const { duration = 4000, link } = options;
        set((s) => ({ toasts: [...s.toasts, { id, type, message, link }] }));

        if (duration > 0) {
            setTimeout(() => {
                set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
            }, duration);
        }
    },
    dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
