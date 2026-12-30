import { useEffect } from 'react';
import { create } from 'zustand';

/** The record that is open now, so that "close this deal" says enough to the agent. */
export interface OnScreen { type: string; id: string; label?: string }

export const useOnScreenStore = create<{ entity: OnScreen | null }>(() => ({ entity: null }));

/** Call it where one record is shown. It is forgotten when the record is left. */
export function useOnScreen(type: string, id: string | null | undefined, label?: string | null): void {
    useEffect(() => {
        if (!id) return;
        const entity = { type, id, ...(label ? { label } : {}) };
        useOnScreenStore.setState({ entity });
        return () => useOnScreenStore.setState((s) => (s.entity === entity ? { entity: null } : s));
    }, [type, id, label]);
}
