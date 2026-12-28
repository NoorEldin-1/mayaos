import { create } from 'zustand';
import { ReactNode } from 'react';

interface ModalState {
    isOpen: boolean;
    content: ReactNode | null;
    title: string;
    open: (title: string, content: ReactNode) => void;
    close: () => void;
}

export const useModalStore = create<ModalState>((set) => ({
    isOpen: false,
    content: null,
    title: '',
    open: (title, content) => set({ isOpen: true, title, content }),
    close: () => set({ isOpen: false, content: null, title: '' }),
}));
