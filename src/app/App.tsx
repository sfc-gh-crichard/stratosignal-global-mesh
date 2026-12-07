import { Suspense, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import clsx from 'clsx';
import { ACTS, TABS, tabById } from './tabs';
import { useApp } from './store';
import { HoverTipLayer, hideTip } from '@/ui/HoverTip';
import { SourceChip } from '@/ui/Sources';
import { SOURCES } from '@/data/sources';
import { Loading } from '@/ui/kit';
import { AskMesh } from '@/mesh/AskMesh';

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <div className="flex items-center gap-2.5 px-3 py-4">
      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center">
        <div className="absolute inset-0 rounded-full bg-iri-500/30 blur-md" />
        <svg viewBox="0 0 64 64" className="relative h-9 w-9">
          <defs>
            <radialGradient id="bg" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#8fe3ff" />
              <stop offset="100%" stopColor="#1167e8" />
            </radialGradient>
          </defs>
          <circle cx="32" cy="32" r="13" fill="url(#bg)" />
          <ellipse cx="32" cy="32" rx="27" ry="8.5" fill="none" stroke="#4cc9ff" strokeWidth="2.2" transform="rotate(-35 32 32)" />
          <ellipse cx="32" cy="32" rx="27" ry="8.5" fill="none" stroke="#9d7bff" strokeWidth="1.4" opacity=".7" transform="rotate(35 32 32)" />
          <circle cx="53" cy="18" r="3.2" fill="#fff" />
        </svg>
      </div>
      {!collapsed && (
        <div className="leading-tight">
          <div className="text-[13.5px] font-bold tracking-wide text-white">GLOBAL MESH</div>
          <div className="text-[10px] font-medium uppercase tracking-[0.2em] text-iri-300/80">Constellation Intelligence</div>
        </div>
      )}
    </div>
  );
}

/** Content hash of the running build (server/buildStamp.mjs): local dev and the hosted app match when this matches. */
function BuildChip({ collapsed }: { collapsed: boolean }) {
  const [b, setB] = useState<{ stamp: string; runtime: string | null } | null>(null);
  useEffect(() => {
    fetch('/api/mesh/health')
      .then((r) => r.json())
      .then((h) => h.build && setB({ stamp: h.build.stamp, runtime: h.runtime }))
      .catch(() => undefined);
  }, []);
  if (!b || collapsed) return null;
  return (
    <div className="mono px-2 pb-1.5 text-[9.5px] text-slate-600" title="Build stamp: content hash of src, server and public. Local and hosted match when this matches.">
      build {b.stamp} · {b.runtime === 'sar' ? 'App Runtime' : 'local'}
    </div>
  );
}

function Sidebar() {
  const { tab, setTab, collapsed, toggleCollapsed } = useApp();
  return (
    <nav className={clsx('relative z-30 flex h-full shrink-0 flex-col border-r border-white/[0.06] bg-ink-900/80 backdrop-blur-xl transition-[width] duration-300', collapsed ? 'w-[64px]' : 'w-[248px]')}>
      <Brand collapsed={collapsed} />
      <div className="flex-1 space-y-4 overflow-y-auto px-2 pb-4">
        {ACTS.map((act) => (
          <div key={act}>
            {!collapsed && <div className="label px-2 pb-1.5 text-[9.5px] text-slate-500">{act}</div>}
            <div className="space-y-0.5">
              {TABS.filter((t) => t.act === act).map((t) => {
                const active = t.id === tab;
                const hasMkt = t.sources.some((s) => SOURCES[s]?.kind === 'marketplace');
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    title={collapsed ? t.title : undefined}
                    className={clsx(
                      'group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition',
                      active ? 'bg-iri-500/15 text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100',
                    )}
                  >
                    {active && <motion.span layoutId="nav-active" className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-iri-400 shadow-[0_0_12px_#4cc9ff]" />}
                    <Icon size={17} className={clsx('shrink-0', active ? 'text-iri-300' : 'text-slate-500 group-hover:text-slate-300')} />
                    {!collapsed && <span className="flex-1 truncate">{t.title}</span>}
                    {!collapsed && hasMkt && <span className="rounded bg-snow/15 px-1 py-[1px] text-[9px] font-bold tracking-wider text-snow">MKT</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-white/[0.06] p-2">
        {!collapsed && (
          <div className="px-2 pb-2 text-[10.5px] leading-relaxed text-slate-500">
            <kbd>[</kbd> <kbd>]</kbd> switch tabs · <kbd>\</kbd> sidebar
          </div>
        )}
        <BuildChip collapsed={collapsed} />
        <button onClick={toggleCollapsed} className="flex w-full items-center justify-center gap-2 rounded-lg py-1.5 text-[12px] text-slate-500 hover:bg-white/5 hover:text-slate-200">
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          {!collapsed && 'Collapse'}
        </button>
      </div>
    </nav>
  );
}

function Header() {
  const tab = tabById(useApp((s) => s.tab));
  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-6 bg-gradient-to-b from-ink-950/90 via-ink-950/50 to-transparent px-6 pb-10 pt-4">
      <AnimatePresence mode="wait">
        <motion.div key={tab.id} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }} className="pointer-events-auto min-w-0">
          <div className="label text-iri-300/80">{tab.act}</div>
          <h1 className="text-glow text-[22px] font-semibold tracking-tight text-white">{tab.title}</h1>
          <p className="max-w-[640px] text-[13px] text-slate-400">{tab.subtitle}</p>
        </motion.div>
      </AnimatePresence>
      <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5 pt-1">
        {tab.sources.map((s) => (
          <SourceChip key={s} id={s} />
        ))}
      </div>
    </header>
  );
}

export default function App() {
  const { tab, setTab, toggleCollapsed } = useApp();
  const def = tabById(tab);
  const Comp = def.component;

  useEffect(() => {
    const onHash = () => {
      const id = window.location.hash.replace(/^#\/?/, '');
      if (id && id !== useApp.getState().tab) useApp.setState({ tab: id });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      const i = TABS.findIndex((x) => x.id === useApp.getState().tab);
      if (e.key === ']') setTab(TABS[(i + 1) % TABS.length].id);
      else if (e.key === '[') setTab(TABS[(i - 1 + TABS.length) % TABS.length].id);
      else if (e.key === '\\') toggleCollapsed();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setTab, toggleCollapsed]);

  useEffect(() => hideTip(), [tab]);

  return (
    <div className="flex h-full w-full bg-ink-950">
      <Sidebar />
      <main className="relative h-full min-w-0 flex-1 overflow-hidden">
        <Header />
        <Suspense fallback={<Loading label="Loading view" />}>
          <div key={def.id} className="absolute inset-0">
            <Comp />
          </div>
        </Suspense>
      </main>
      <HoverTipLayer />
      <AskMesh />
    </div>
  );
}
