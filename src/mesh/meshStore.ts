import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { meshApi, splitAnswer, streamAgent, dataClassesFor, sqlForSpec, specFields } from './agentClient';
import { pageContext, dashboardContext } from './context';
import type { Dashboard, DashboardCard, MeshChart, MeshMessage } from './types';

const uid = () => Math.random().toString(36).slice(2, 10);

export interface Toast {
  id: string;
  text: string;
  tone?: 'ok' | 'info' | 'bad';
  action?: { label: string; run: () => void };
}

export type ChatView = 'min' | 'panel' | 'popout';
export type ChatScope = 'page' | 'studio';

interface MeshState {
  /** How the chat is shown: minimized to the bubble, side panel (docked in Dashboard Studio), or the large centered pop-out. */
  chatView: Record<ChatScope, ChatView>;
  /** An answer finished while the chat was minimized. */
  unread: boolean;
  threadId: number | null;
  parentId: number;
  messages: MeshMessage[];
  busy: boolean;
  draft: string;
  focusTick: number;
  /** Card the next message is about (set by "Ask about this"). */
  attachedCardId: string | null;
  dashboards: Dashboard[];
  activeDashboardId: string | null;
  execView: 'briefing' | 'studio';
  selection: string | null;
  drawerOpen: boolean;
  drawerCount: number;
  toast: Toast | null;
  sharePrefs: { summary: boolean; author: string };

  setChatView: (scope: ChatScope, v: ChatView) => void;
  setDraft: (v: string, focus?: boolean) => void;
  send: (text: string, scope?: ChatScope) => Promise<void>;
  stop: () => void;
  newConversation: () => void;
  attachCard: (cardId: string | null) => void;

  createDashboard: (name?: string) => string;
  renameDashboard: (id: string, name: string) => void;
  deleteDashboard: (id: string) => void;
  setActiveDashboard: (id: string) => void;
  addChart: (chart: MeshChart, msg: MeshMessage, question: string, dashboardId?: string) => void;
  updateCard: (dashId: string, cardId: string, patch: Partial<DashboardCard>) => void;
  removeCard: (dashId: string, cardId: string) => void;
  moveCard: (dashId: string, from: number, to: number) => void;
  refreshCard: (dashId: string, cardId: string) => Promise<void>;
  setExecView: (v: 'briefing' | 'studio') => void;
  setSelection: (s: string | null) => void;
  setDrawerOpen: (v: boolean) => void;
  showToast: (t: Omit<Toast, 'id'>) => void;
  setSharePrefs: (p: Partial<MeshState['sharePrefs']>) => void;
}

let controller: AbortController | null = null;

const emptyAssistant = (): MeshMessage => ({
  id: uid(),
  role: 'assistant',
  text: '',
  status: 'streaming',
  statusText: 'Planning the next steps',
  steps: [],
  charts: [],
  tables: [],
  citations: [],
  followUps: [],
  sqls: [],
  createdAt: Date.now(),
});

export const useMesh = create<MeshState>()(
  persist(
    (set, get) => ({
      chatView: { page: 'min', studio: 'panel' },
      unread: false,
      threadId: null,
      parentId: 0,
      messages: [],
      busy: false,
      draft: '',
      focusTick: 0,
      attachedCardId: null,
      dashboards: [],
      activeDashboardId: null,
      execView: 'briefing',
      selection: null,
      drawerOpen: false,
      drawerCount: 0,
      toast: null,
      sharePrefs: { summary: true, author: '' },

      setChatView: (scope, v) => set((s) => ({ chatView: { ...s.chatView, [scope]: v }, unread: v === 'min' ? s.unread : false })),
      setDraft: (draft, focus = true) => set((s) => ({ draft, focusTick: focus ? s.focusTick + 1 : s.focusTick })),

      send: async (raw, scope = 'page') => {
        const text = raw.trim();
        if (!text || get().busy) return;
        const s = get();
        const dash = s.dashboards.find((d) => d.id === s.activeDashboardId) ?? null;
        const focus = dash?.cards.find((c) => c.id === s.attachedCardId);
        let preamble: string;
        let contextLabel: string;
        if (scope === 'studio' && dash) {
          preamble = dashboardContext(dash, focus);
          contextLabel = focus ? `About: ${focus.title}` : `Dashboard: ${dash.name}`;
        } else {
          const pc = pageContext(s.selection);
          preamble = pc.text;
          contextLabel = s.selection ? `${pc.label} · ${s.selection.slice(0, 40)}` : pc.label;
        }
        const user: MeshMessage = { ...emptyAssistant(), role: 'user', text, contextLabel, status: 'done', statusText: undefined };
        const asst = emptyAssistant();
        set({ messages: [...s.messages, user, asst], busy: true, draft: '', attachedCardId: null });
        const patch = (p: (m: MeshMessage) => MeshMessage) => set((st) => ({ messages: st.messages.map((m) => (m.id === asst.id ? p(m) : m)) }));
        controller = new AbortController();
        const started = performance.now();
        try {
          let threadId = get().threadId;
          if (!threadId) {
            try {
              threadId = (await meshApi.createThread()).thread_id;
              set({ threadId, parentId: 0 });
            } catch {
              threadId = null; // stateless fallback
            }
          }
          const assistantId = await streamAgent({ threadId, parentId: get().parentId, text: `${preamble}\n\n${text}`, signal: controller.signal, onPatch: patch });
          if (assistantId) set({ parentId: assistantId });
          patch((m) => {
            const { body, followUps, sources } = splitAnswer(m.text);
            return { ...m, text: body, followUps: followUps.length ? followUps : m.followUps, sources, status: 'done', statusText: undefined, durationMs: performance.now() - started, steps: m.steps.map((x) => (x.status === 'running' ? { ...x, status: 'done' } : x)) };
          });
        } catch (e) {
          const aborted = (e as Error).name === 'AbortError';
          patch((m) => ({ ...m, status: aborted ? 'cancelled' : 'error', error: aborted ? undefined : String((e as Error).message ?? e), statusText: undefined }));
          // A failed turn can leave the thread's parent pointer stale; start a fresh thread next time.
          if (!aborted) set({ threadId: null, parentId: 0 });
        } finally {
          controller = null;
          set((st) => ({ busy: false, unread: st.unread || st.chatView[scope] === 'min' }));
        }
      },

      stop: () => controller?.abort(),
      newConversation: () => {
        controller?.abort();
        set({ messages: [], threadId: null, parentId: 0, busy: false, attachedCardId: null });
      },
      // "Ask about this" on a card: bring the Studio chat back if it was minimized.
      attachCard: (attachedCardId) =>
        set((s) => ({
          attachedCardId,
          focusTick: s.focusTick + 1,
          chatView: attachedCardId && s.chatView.studio === 'min' ? { ...s.chatView, studio: 'panel' } : s.chatView,
        })),

      createDashboard: (name) => {
        const id = uid();
        const n = name?.trim() || (get().dashboards.length ? `Dashboard ${get().dashboards.length + 1}` : 'Executive Briefing');
        set((s) => ({ dashboards: [...s.dashboards, { id, name: n, createdAt: Date.now(), cards: [] }], activeDashboardId: id }));
        return id;
      },
      renameDashboard: (id, name) => set((s) => ({ dashboards: s.dashboards.map((d) => (d.id === id ? { ...d, name: name.trim() || d.name } : d)) })),
      deleteDashboard: (id) =>
        set((s) => {
          const dashboards = s.dashboards.filter((d) => d.id !== id);
          return { dashboards, activeDashboardId: s.activeDashboardId === id ? (dashboards[0]?.id ?? null) : s.activeDashboardId };
        }),
      setActiveDashboard: (activeDashboardId) => set({ activeDashboardId }),

      addChart: (chart, msg, question, dashboardId) => {
        let target = dashboardId ?? get().activeDashboardId ?? get().dashboards[0]?.id;
        if (!target || !get().dashboards.some((d) => d.id === target)) target = get().createDashboard();
        const match = msg.sqls.length ? sqlForSpec(chart.spec, msg.sqls) : { sql: chart.sql, exact: !!chart.sqlExact };
        const card: DashboardCard = {
          id: uid(),
          title: chart.title,
          note: '',
          question,
          spec: chart.spec,
          sql: match.sql,
          sqlExact: match.exact,
          sources: msg.sources,
          dataClasses: dataClassesFor(`${chart.title} ${msg.sources ?? ''}`, chart.sql),
          size: 'normal',
          createdAt: Date.now(),
        };
        set((s) => ({ dashboards: s.dashboards.map((d) => (d.id === target ? { ...d, cards: [...d.cards, card] } : d)), activeDashboardId: target }));
        const d = get().dashboards.find((x) => x.id === target)!;
        get().showToast({ text: `Added "${chart.title}" to ${d.name}`, tone: 'ok', action: { label: 'Open Dashboard Studio', run: () => openStudio() } });
      },
      updateCard: (dashId, cardId, p) =>
        set((s) => ({ dashboards: s.dashboards.map((d) => (d.id === dashId ? { ...d, cards: d.cards.map((c) => (c.id === cardId ? { ...c, ...p } : c)) } : d)) })),
      removeCard: (dashId, cardId) => set((s) => ({ dashboards: s.dashboards.map((d) => (d.id === dashId ? { ...d, cards: d.cards.filter((c) => c.id !== cardId) } : d)) })),
      moveCard: (dashId, from, to) =>
        set((s) => ({
          dashboards: s.dashboards.map((d) => {
            if (d.id !== dashId || to < 0 || to >= d.cards.length) return d;
            const cards = [...d.cards];
            const [c] = cards.splice(from, 1);
            cards.splice(to, 0, c);
            return { ...d, cards };
          }),
        })),
      refreshCard: async (dashId, cardId) => {
        const card = get().dashboards.find((d) => d.id === dashId)?.cards.find((c) => c.id === cardId);
        if (!card?.sql) return;
        const r = await meshApi.sql(card.sql);
        // Only swap data in when the query still returns every field the chart encodes.
        const cols = new Set((r.columns.length ? r.columns : Object.keys(r.rows[0] ?? {})).map((c) => c.toLowerCase()));
        const missing = specFields(card.spec).filter((f) => !cols.has(f.toLowerCase()));
        if (missing.length) throw new Error(`the saved query no longer returns ${missing.join(', ')}`);
        get().updateCard(dashId, cardId, { spec: { ...card.spec, data: { values: r.rows } }, refreshedAt: Date.now() });
      },
      setExecView: (execView) => set({ execView }),
      setSelection: (selection) => set({ selection }),
      // counted, so one drawer closing while another opens keeps the chat bubble clear
      setDrawerOpen: (open) =>
        set((s) => {
          const drawerCount = Math.max(0, s.drawerCount + (open ? 1 : -1));
          return { drawerCount, drawerOpen: drawerCount > 0 };
        }),
      showToast: (t) => {
        const id = uid();
        set({ toast: { ...t, id } });
        setTimeout(() => get().toast?.id === id && set({ toast: null }), 6000);
      },
      setSharePrefs: (p) => set((s) => ({ sharePrefs: { ...s.sharePrefs, ...p } })),
    }),
    {
      name: 'global-mesh-ask-mesh',
      version: 1,
      partialize: (s) => ({
        chatView: s.chatView,
        threadId: s.threadId,
        parentId: s.parentId,
        messages: s.messages.slice(-30).map((m) => ({ ...m, tables: m.tables.map((t) => ({ ...t, rows: t.rows.slice(0, 300) })) })),
        dashboards: s.dashboards,
        activeDashboardId: s.activeDashboardId,
        execView: s.execView,
        sharePrefs: s.sharePrefs,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        // A reload mid-stream leaves half-finished turns: mark them so the UI doesn't spin forever.
        state.messages = state.messages.map((m) => (m.status === 'streaming' ? { ...m, status: 'cancelled', statusText: undefined } : m));
        // Cards saved before SQL matching existed: re-check their SQL against the chart fields.
        state.dashboards = state.dashboards.map((d) => ({
          ...d,
          cards: d.cards.map((c) => {
            if (c.sqlExact !== undefined || !c.sql) return c;
            const pool = [c.sql, ...state.messages.filter((m) => m.charts.some((x) => x.spec?.title === c.spec?.title)).flatMap((m) => m.sqls)];
            const m = sqlForSpec(c.spec, [...new Set(pool)]);
            return { ...c, sql: m.sql, sqlExact: m.exact };
          }),
        }));
      },
    },
  ),
);

/** Navigate to Executive Command > Dashboard Studio (used by toasts and the bubble). */
export function openStudio() {
  useMesh.getState().setExecView('studio');
  window.location.hash = '/exec';
  import('@/app/store').then(({ useApp }) => useApp.getState().setTab('exec'));
}
