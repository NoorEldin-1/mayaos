import { create } from 'zustand';

const COLLAPSED_KEY = 'kha.sidebarCollapsed';

// Below this the rail defaults to icons-only, so the nav does not eat the width
// a phone screen needs for the page itself.
const MOBILE_QUERY = '(max-width: 767px)';

function storedPreference(): boolean | null {
    if (typeof window === 'undefined') return null;
    const stored = localStorage.getItem(COLLAPSED_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
    return null;
}

function readCollapsed(): boolean {
    if (typeof window === 'undefined') return false;
    return storedPreference() ?? window.matchMedia(MOBILE_QUERY).matches;
}

interface SidebarState {
    collapsed: boolean;
    toggleCollapsed: () => void;
}

export const useSidebarStore = create<SidebarState>((set, get) => ({
    collapsed: readCollapsed(),

    toggleCollapsed: () => {
        const next = ! get().collapsed;
        localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
        set({ collapsed: next });
    },
}));

// Follow the viewport only until the user makes a choice of their own — after
// that their preference wins on every screen size.
if (typeof window !== 'undefined') {
    window.matchMedia(MOBILE_QUERY).addEventListener('change', (event) => {
        if (storedPreference() === null) useSidebarStore.setState({ collapsed: event.matches });
    });
}
