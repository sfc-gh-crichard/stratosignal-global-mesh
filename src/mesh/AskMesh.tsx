import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import clsx from 'clsx';
import { ArrowUp, Maximize2, Minus, MessageSquarePlus, PanelRight, Paperclip, Sparkles, Square, X, LayoutDashboard, CheckCircle2, Info, TriangleAlert, Loader2 } from 'lucide-react';
import { useApp } from '@/app/store';
import { tabById } from '@/app/tabs';
import { useMesh, openStudio, type ChatScope, type ChatView } from './meshStore';
import { meshApi } from './agentClient';
import { MessageView, ChatRoomy } from './MessageView';
import { STARTERS, STUDIO_STARTERS } from './context';
import { preloadVega } from './vega';

function useHealth() {
  const [h, setH] = useState<{ configured: boolean; agent: string } | null>(null);
  useEffect(() => {
    meshApi
      .health()
      .then((x) => {
        setH(x);
        // Resume the agent's warehouse in the background so the first question doesn't pay for it.
        if (x.configured) meshApi.warm().catch(() => undefined);
        // Fetch the chart libraries while the user is still reading the page.
        (window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500)))(() => preloadVega());
      })
      .catch(() => setH({ configured: false, agent: '' }));
  }, []);
  return h;
}

function Composer({ scope }: { scope: 'page' | 'studio' }) {
  const { draft, setDraft, send, busy, stop, focusTick, attachedCardId, attachCard, dashboards, activeDashboardId } = useMesh();
  const ref = useRef<HTMLTextAreaElement>(null);
  const attached = scope === 'studio' ? dashboards.find((d) => d.id === activeDashboardId)?.cards.find((c) => c.id === attachedCardId) : undefined;
  useEffect(() => {
    ref.current?.focus();
  }, [focusTick]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(140, el.scrollHeight)}px`;
  }, [draft]);
  const submit = () => {
    if (!busy && draft.trim()) void send(draft, scope);
  };
  return (
    <div className="p-3">
      {attached && (
        <div className="mb-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-iri-500/15 py-0.5 pl-2 pr-1 text-[11px] text-iri-100">
          <Paperclip size={11} />
          <span className="truncate">Asking about: {attached.title}</span>
          <button onClick={() => attachCard(null)} className="rounded-full p-0.5 hover:bg-white/10" aria-label="Remove attachment">
            <X size={11} />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2 rounded-xl border border-white/12 bg-ink-900/70 px-3 py-2 focus-within:border-iri-400/50">
        <textarea
          ref={ref}
          value={draft}
          onChange={(e) => setDraft(e.target.value, false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
          placeholder={scope === 'studio' ? 'Ask about this dashboard…' : 'Ask Mesh anything about StratoSignal…'}
          className="max-h-[140px] min-h-[22px] flex-1 resize-none bg-transparent text-[13px] text-white outline-none placeholder:text-slate-500"
        />
        {busy ? (
          <button onClick={stop} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20" aria-label="Stop">
            <Square size={12} fill="currentColor" />
          </button>
        ) : (
          <button onClick={submit} disabled={!draft.trim()} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-iri-500 text-white shadow-[0_0_14px_rgba(31,162,255,0.6)] transition hover:bg-iri-400 disabled:bg-white/10 disabled:text-slate-500 disabled:shadow-none" aria-label="Send">
            <ArrowUp size={15} />
          </button>
        )}
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
        <span>Cortex Agent · STRATOSIGNAL_MESH.AGENTS.ASK_MESH</span>
        <span>
          <kbd>Enter</kbd> send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line
        </span>
      </div>
    </div>
  );
}

/** Conversation + composer. Rendered as the floating side panel, docked in Dashboard Studio, or inside the pop-out window. */
export function ChatPanel({ scope, view, className }: { scope: ChatScope; view: ChatView; className?: string }) {
  const { messages, send, newConversation, busy, setDraft, setChatView } = useMesh();
  const popout = view === 'popout';
  // In the pop-out, keep text at a readable width; charts inside still get the extra room.
  const column = popout ? 'mx-auto w-full max-w-[980px]' : '';
  const tabId = useApp((s) => s.tab);
  const tab = tabById(tabId);
  const health = useHealth();
  const scroller = useRef<HTMLDivElement>(null);
  const starters = scope === 'studio' ? STUDIO_STARTERS : (STARTERS[tabId] ?? STARTERS.exec);
  const last = messages[messages.length - 1];
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages.length, last?.text, last?.charts.length, last?.steps.length]);

  const questionFor = useMemo(() => {
    const map = new Map<string, string>();
    let q = '';
    for (const m of messages) {
      if (m.role === 'user') q = m.text;
      else map.set(m.id, q);
    }
    return map;
  }, [messages]);

  return (
    <div className={clsx('flex min-h-0 flex-col', className)}>
      <div className="relative flex items-center gap-2.5 border-b border-white/10 px-4 py-3">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-iri-400 to-transparent" />
        <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-iri-300 to-iri-600 shadow-[0_0_18px_rgba(76,201,255,0.55)]">
          <Sparkles size={15} className="text-white" />
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[13.5px] font-semibold text-white">Ask Mesh</div>
          <div className="truncate text-[10.5px] text-slate-400">{scope === 'studio' ? 'Answers about this dashboard' : `Context: ${tab.title}`}</div>
        </div>
        <button onClick={newConversation} disabled={busy} className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40" title="New conversation">
          <MessageSquarePlus size={15} />
        </button>
        {popout ? (
          <button onClick={() => setChatView(scope, 'panel')} className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white" title={scope === 'studio' ? 'Dock beside the dashboard' : 'Dock to the side'}>
            <PanelRight size={15} />
          </button>
        ) : (
          <button onClick={() => setChatView(scope, 'popout')} className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white" title="Pop out: larger window">
            <Maximize2 size={15} />
          </button>
        )}
        <button onClick={() => setChatView(scope, 'min')} className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white" title="Minimize to the bubble (Esc)">
          <Minus size={15} />
        </button>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
       <ChatRoomy.Provider value={popout}>
       <div className={clsx('space-y-4', column)}>
        {health && !health.configured && (
          <div className="flex gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12px] text-slate-200">
            <TriangleAlert size={14} className="mt-0.5 shrink-0 text-warn" />
            Ask Mesh isn't connected. Add MESH_SNOWFLAKE_HOST and MESH_PAT to .env.local and restart the app.
          </div>
        )}
        {messages.length === 0 && (
          <div className="space-y-3 pt-1">
            <div className="text-[13px] leading-relaxed text-slate-300">
              Ask in plain English. Answers come from StratoSignal's reported results, Snowflake Marketplace data and filings, with the chart, SQL and sources behind them.
              {scope === 'page' && ' Save any chart to your dashboard in Executive Command.'}
            </div>
            <div className="label">{scope === 'studio' ? 'Try asking' : `Suggested for ${tab.title}`}</div>
            <div className="flex flex-col gap-1.5">
              {starters.map((q) => (
                <button key={q} onClick={() => void send(q, scope)} className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-[12.5px] text-slate-200 transition hover:border-iri-400/40 hover:bg-iri-500/10">
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <MessageView
            key={m.id}
            msg={m}
            question={questionFor.get(m.id) ?? ''}
            onFollowUp={(q) => void send(q, scope)}
            onRetry={m.role === 'assistant' && i === messages.length - 1 ? () => setDraft(questionFor.get(m.id) ?? '') : undefined}
          />
        ))}
       </div>
       </ChatRoomy.Provider>
      </div>
      <div className="border-t border-white/10">
        <div className={column}>
          <Composer scope={scope} />
        </div>
      </div>
    </div>
  );
}

function ToastLayer() {
  const toast = useMesh((s) => s.toast);
  const Icon = toast?.tone === 'bad' ? TriangleAlert : toast?.tone === 'ok' ? CheckCircle2 : Info;
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          className="glass-strong fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2.5 text-[12.5px] text-white"
        >
          <Icon size={15} className={toast.tone === 'bad' ? 'text-bad' : toast.tone === 'ok' ? 'text-ok' : 'text-iri-300'} />
          <span>{toast.text}</span>
          {toast.action && (
            <button
              onClick={() => {
                toast.action!.run();
                useMesh.setState({ toast: null });
              }}
              className="rounded-md bg-iri-500/25 px-2 py-1 text-[11.5px] font-semibold text-iri-100 hover:bg-iri-500/40"
            >
              {toast.action.label}
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Ask Mesh on every tab, in three views: minimized to the bubble, the side panel, and a large centered pop-out.
 * In Dashboard Studio the side panel is docked in the page (DashboardStudio.tsx); this renders its bubble and pop-out.
 */
export function AskMesh() {
  const { chatView, setChatView, unread, busy, drawerOpen, execView, dashboards, setDraft } = useMesh();
  const tab = useApp((s) => s.tab);
  const scope: ChatScope = tab === 'exec' && execView === 'studio' ? 'studio' : 'page';
  const view = chatView[scope];
  const cards = dashboards.reduce((n, d) => n + d.cards.length, 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      const v = useMesh.getState().chatView[scope];
      // Esc steps down one view: pop-out -> side panel -> bubble.
      if (e.key === 'Escape' && v !== 'min') setChatView(scope, v === 'popout' ? 'panel' : 'min');
      if (e.key === '/' && !typing && v === 'min') {
        e.preventDefault();
        setChatView(scope, 'panel');
        setDraft(useMesh.getState().draft);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scope, setChatView, setDraft]);

  const right = drawerOpen ? 436 : 20;
  const showPanel = scope === 'page' && view === 'panel';
  return (
    <>
      <ToastLayer />
      <AnimatePresence>
        {showPanel && (
          <motion.div
            key="mesh-panel"
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            className="glass-strong fixed bottom-[88px] z-50 flex flex-col overflow-hidden rounded-2xl shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85)]"
            style={{ right, width: 'min(440px, calc(100vw - 40px))', height: 'min(76vh, 780px)' }}
          >
            <ChatPanel scope="page" view="panel" className="h-full" />
          </motion.div>
        )}
        {view === 'popout' && (
          <motion.div
            key="mesh-popout"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-[55] flex items-center justify-center bg-black/55 p-6 backdrop-blur-[3px] md:p-10"
            onMouseDown={(e) => e.target === e.currentTarget && setChatView(scope, 'min')}
          >
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 320, damping: 30 }}
              className="glass-strong flex h-full max-h-[920px] w-full max-w-[1240px] flex-col overflow-hidden rounded-2xl shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9)]"
              role="dialog"
              aria-label="Ask Mesh"
            >
              <ChatPanel scope={scope} view="popout" className="h-full" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* The bubble: always reachable except while the pop-out covers the page or the chat is docked in Studio. */}
      {view !== 'popout' && !(scope === 'studio' && view === 'panel') && (
        <div className="fixed bottom-5 z-50 flex items-center gap-2 transition-[right] duration-300" style={{ right }}>
          {view === 'min' && cards > 0 && scope === 'page' && (
            <button onClick={openStudio} className="glass hidden items-center gap-1.5 rounded-full px-3 py-2 text-[11.5px] text-slate-200 hover:text-white md:flex" title="Open Dashboard Studio">
              <LayoutDashboard size={13} className="text-iri-300" /> {cards} saved
            </button>
          )}
          <button
            onClick={() => setChatView(scope, view === 'min' ? 'panel' : 'min')}
            className={clsx(
              'relative flex h-14 items-center gap-2 rounded-full bg-gradient-to-br from-iri-400 to-iri-600 pl-4 pr-5 text-[13px] font-semibold text-white transition hover:brightness-110',
              view === 'min' && 'mesh-bubble',
            )}
            aria-label={view === 'min' ? 'Open Ask Mesh' : 'Minimize Ask Mesh'}
            title={view === 'min' ? 'Ask Mesh (press /)' : 'Minimize (Esc)'}
          >
            {view !== 'min' ? <Minus size={20} /> : busy ? <Loader2 size={20} className="animate-spin" /> : <Sparkles size={20} />}
            <span>{view !== 'min' ? 'Minimize' : busy ? 'Answering…' : 'Ask Mesh'}</span>
            {view === 'min' && unread && !busy && <span className="absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-ink-950 bg-ok" title="New answer" />}
          </button>
          {view === 'min' && (
            <button
              onClick={() => setChatView(scope, 'popout')}
              className="glass flex h-10 w-10 items-center justify-center rounded-full text-slate-300 transition hover:text-white"
              title="Open the large pop-out"
              aria-label="Open Ask Mesh pop-out"
            >
              <Maximize2 size={16} />
            </button>
          )}
        </div>
      )}
    </>
  );
}
