import { create } from 'zustand';

interface AppState {
  tab: string;
  collapsed: boolean;
  focusNorad: number | null;
  setTab: (t: string) => void;
  toggleCollapsed: () => void;
  openTwin: (norad: number) => void;
}

const initialTab = () => (typeof window !== 'undefined' && window.location.hash.replace(/^#\/?/, '')) || 'launchpad';

export const useApp = create<AppState>((set) => ({
  tab: initialTab(),
  collapsed: false,
  focusNorad: null,
  setTab: (tab) => {
    if (window.location.hash !== `#/${tab}`) window.location.hash = `/${tab}`;
    set({ tab });
  },
  toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
  openTwin: (norad) => {
    window.location.hash = '/twin';
    set({ tab: 'twin', focusNorad: norad });
  },
}));
