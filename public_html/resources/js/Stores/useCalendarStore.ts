import { create } from 'zustand';
import { Post } from '@/Types';
import dayjs, { Dayjs } from 'dayjs';

type CalendarView = 'month' | 'week' | 'day' | 'list';

interface CalendarState {
    view: CalendarView;
    currentDate: Dayjs;
    selectedDate: Dayjs | null;
    posts: Post[];
    loading: boolean;
    setView: (view: CalendarView) => void;
    setCurrentDate: (date: Dayjs) => void;
    setSelectedDate: (date: Dayjs | null) => void;
    setPosts: (posts: Post[]) => void;
    setLoading: (loading: boolean) => void;
    prev: () => void;
    next: () => void;
    today: () => void;
}

export const useCalendarStore = create<CalendarState>((set, get) => ({
    view: 'month',
    currentDate: dayjs(),
    selectedDate: null,
    posts: [],
    loading: false,

    setView: (view) => set({ view }),
    setCurrentDate: (currentDate) => set({ currentDate }),
    setSelectedDate: (selectedDate) => set({ selectedDate }),
    setPosts: (posts) => set({ posts }),
    setLoading: (loading) => set({ loading }),

    prev: () => {
        const { view, currentDate } = get();
        const unit = view === 'day' ? 'day' : view === 'week' ? 'week' : 'month';
        set({ currentDate: currentDate.subtract(1, unit) });
    },
    next: () => {
        const { view, currentDate } = get();
        const unit = view === 'day' ? 'day' : view === 'week' ? 'week' : 'month';
        set({ currentDate: currentDate.add(1, unit) });
    },
    today: () => set({ currentDate: dayjs() }),
}));
