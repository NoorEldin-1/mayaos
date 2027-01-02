import { create } from 'zustand';
import { ReactNode } from 'react';

/** One or two answers, a window, a longer form, room for lines and tables, a question that needs an answer, or a drawer from the side. */
export type Look = 'small' | 'form' | 'roomy' | 'wide' | 'ask' | 'side';

interface ModalState {
    isOpen: boolean;
    content: ReactNode | null;
    title: string;
    look: Look;
    /** Something was typed in it and not saved yet. */
    dirty: boolean;
    /** Asking whether to leave what was typed. */
    asking: boolean;
    touch: () => void;
    /** Everything is saved now. */
    clean: () => void;
    stay: () => void;
    /** Closes, but asks first when something would be lost. */
    leave: () => void;
    open: (title: string, content: ReactNode, look?: boolean | Look) => void;
    close: () => void;
}

export const useModalStore = create<ModalState>((set, get) => ({
    isOpen: false,
    content: null,
    title: '',
    look: 'form',
    dirty: false,
    asking: false,
    touch: () => { if (!get().dirty) set({ dirty: true }); },
    clean: () => set({ dirty: false, asking: false }),
    stay: () => set({ asking: false }),
    leave: () => (get().dirty ? set({ asking: true }) : get().close()),
    open: (title, content, look = false) => set({ isOpen: true, title, content, look: typeof look === 'string' ? look : look ? 'wide' : 'form', dirty: false, asking: false }),
    close: () => set({ isOpen: false, content: null, title: '', dirty: false, asking: false }),
}));
