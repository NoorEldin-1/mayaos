import { create } from 'zustand';
import { ReactNode } from 'react';

interface ModalState {
    isOpen: boolean;
    content: ReactNode | null;
    title: string;
    /** Room for more than a form. */
    wide: boolean;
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
    open: (title: string, content: ReactNode, wide?: boolean) => void;
    close: () => void;
}

export const useModalStore = create<ModalState>((set, get) => ({
    isOpen: false,
    content: null,
    title: '',
    wide: false,
    dirty: false,
    asking: false,
    touch: () => { if (!get().dirty) set({ dirty: true }); },
    clean: () => set({ dirty: false, asking: false }),
    stay: () => set({ asking: false }),
    leave: () => (get().dirty ? set({ asking: true }) : get().close()),
    open: (title, content, wide = false) => set({ isOpen: true, title, content, wide, dirty: false, asking: false }),
    close: () => set({ isOpen: false, content: null, title: '', dirty: false, asking: false }),
}));
