import { useState } from 'react';
import clsx from 'clsx';
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
  Download,
  GripVertical,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Sparkles,
  Trash2,
  Wand2,
  Copy,
  X,
} from 'lucide-react';
import { Segmented } from '@/ui/kit';
import { useMesh } from './meshStore';
import { VegaChart } from './VegaChart';
import { ChatPanel } from './AskMesh';
import { DataClassBadges } from './MessageView';
import { shareDashboard } from './shareHtml';
import { downloadCocoBrief } from './cocoBrief';
import type { Dashboard, DashboardCard } from './types';

/** Briefing | Dashboard Studio switch shown at the top of Executive Command. */
export function ExecViewSwitch() {
  const { execView, setExecView, dashboards } = useMesh();
  const n = dashboards.reduce((s, d) => s + d.cards.length, 0);
  return (
    <Segmented
      value={execView}
      onChange={setExecView}
      options={[
        { value: 'briefing', label: 'Briefing' },
        {
          value: 'studio',
          label: (
            <span className="inline-flex items-center gap-1.5">
              <LayoutDashboard size={13} /> Dashboard Studio{n ? <span className="rounded-full bg-iri-500/30 px-1.5 text-[10px] text-iri-100">{n}</span> : null}
            </span>
          ),
        },
      ]}
    />
  );
}

const ago = (t?: number) => {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString();
};

function Card({ d, c, index }: { d: Dashboard; c: DashboardCard; index: number }) {
  const { updateCard, removeCard, moveCard, refreshCard, attachCard, showToast } = useMesh();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(c.title);
  const [refreshing, setRefreshing] = useState(false);
  const [over, setOver] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshCard(d.id, c.id);
      showToast({ text: `Refreshed "${c.title}" from Snowflake`, tone: 'ok' });
    } catch (e) {
      showToast({ text: `Refresh failed: ${String((e as Error).message)}`, tone: 'bad' });
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <div
      className={clsx('glass group relative flex min-w-0 flex-col rounded-xl p-3 transition', c.size === 'wide' && 'lg:col-span-2', over && 'ring-2 ring-iri-400/60')}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const from = Number(e.dataTransfer.getData('text/mesh-card'));
        if (Number.isFinite(from) && from !== index) moveCard(d.id, from, index);
      }}
    >
      <div className="flex items-start gap-1.5">
        <span
          draggable
          onDragStart={(e) => e.dataTransfer.setData('text/mesh-card', String(index))}
          className="mt-0.5 cursor-grab rounded p-0.5 text-slate-500 hover:bg-white/10 hover:text-slate-200 active:cursor-grabbing"
          title="Drag to reorder"
        >
          <GripVertical size={14} />
        </span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                updateCard(d.id, c.id, { title: title.trim() || c.title });
                setEditing(false);
              }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              className="w-full rounded-md border border-iri-400/40 bg-ink-900 px-2 py-0.5 text-[13.5px] font-semibold text-white outline-none"
            />
          ) : (
            <button onClick={() => setEditing(true)} className="group/t flex max-w-full items-start gap-1.5 text-left text-[13.5px] font-semibold leading-snug text-white" title="Rename">
              <span className="line-clamp-2">{c.title}</span>
              <Pencil size={11} className="mt-1 shrink-0 text-slate-500 opacity-0 group-hover/t:opacity-100" />
            </button>
          )}
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 pl-6">
        <DataClassBadges classes={c.dataClasses} />
        <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition group-hover:opacity-100">
          <button onClick={() => attachCard(c.id)} className="inline-flex items-center gap-1 rounded-md bg-iri-500/15 px-2 py-1 text-[11px] font-medium text-iri-100 hover:bg-iri-500/30" title="Ask Mesh about this chart">
            <MessageSquare size={12} /> Ask about this
          </button>
          {c.sql && c.sqlExact !== false && (
            <button onClick={refresh} disabled={refreshing} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="Refresh from Snowflake">
              <RefreshCw size={13} className={clsx(refreshing && 'animate-spin')} />
            </button>
          )}
          <button onClick={() => updateCard(d.id, c.id, { size: c.size === 'wide' ? 'normal' : 'wide' })} className="hidden rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:block" title={c.size === 'wide' ? 'Make normal width' : 'Make full width'}>
            <Columns2 size={13} />
          </button>
          <button onClick={() => moveCard(d.id, index, index - 1)} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="Move earlier">
            <ArrowLeft size={13} />
          </button>
          <button onClick={() => moveCard(d.id, index, index + 1)} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="Move later">
            <ArrowRight size={13} />
          </button>
          <button onClick={() => removeCard(d.id, c.id)} className="rounded-md p-1.5 text-slate-400 hover:bg-bad/15 hover:text-bad" title="Remove from dashboard">
            <Trash2 size={13} />
          </button>
        </div>
      </div>
      <div className="mt-2">
        <VegaChart spec={c.spec} height={c.size === 'wide' ? 280 : 250} hideTitle />
      </div>
      <textarea
        value={c.note}
        onChange={(e) => updateCard(d.id, c.id, { note: e.target.value })}
        placeholder="Add a note for your audience…"
        rows={1}
        className="mt-2 w-full resize-none rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[12px] text-slate-300 outline-none placeholder:text-slate-600 hover:border-white/10 focus:border-iri-400/40 focus:bg-ink-900/60"
      />
      <div className="mt-1 flex items-center justify-between gap-2 px-1.5 text-[10.5px] text-slate-500">
        <span className="truncate" title={c.question}>
          Q: {c.question || '—'}
        </span>
        <span className="shrink-0">{c.refreshedAt ? `Refreshed ${ago(c.refreshedAt)}` : `Added ${ago(c.createdAt)}`}</span>
      </div>
    </div>
  );
}

function ShareButton({ d }: { d: Dashboard }) {
  const { sharePrefs, setSharePrefs, showToast } = useMesh();
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await shareDashboard(d, sharePrefs);
      showToast({ text: `Downloaded ${r.name}${sharePrefs.summary && !r.summarized ? ' (summary unavailable)' : ''}`, tone: 'ok' });
    } catch (e) {
      showToast({ text: `Share failed: ${String((e as Error).message)}`, tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative flex items-center">
      <button
        onClick={run}
        disabled={busy || !d.cards.length}
        className="inline-flex items-center gap-2 rounded-l-lg bg-gradient-to-br from-iri-400 to-iri-600 px-3.5 py-2 text-[12.5px] font-semibold text-white shadow-[0_8px_24px_-8px_rgba(17,103,232,0.9)] transition hover:brightness-110 disabled:opacity-50"
        title="Download this dashboard as a polished, self-contained HTML file"
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
        {busy ? (sharePrefs.summary ? 'Writing summary…' : 'Building…') : 'Share'}
      </button>
      <button onClick={() => setMenu((v) => !v)} className="rounded-r-lg border-l border-white/20 bg-iri-600 px-2 py-2 text-white hover:brightness-110" aria-label="Share options">
        <Settings2 size={14} />
      </button>
      {menu && (
        <div className="glass-strong absolute right-0 top-full z-30 mt-1.5 w-[280px] space-y-3 rounded-xl p-3 text-[12px]">
          <label className="flex items-start gap-2 text-slate-200">
            <input type="checkbox" checked={sharePrefs.summary} onChange={(e) => setSharePrefs({ summary: e.target.checked })} className="mt-0.5 accent-[#4cc9ff]" />
            <span>
              <span className="font-semibold">AI executive summary</span>
              <span className="block text-[11px] text-slate-400">Ask Mesh writes 3 bullets from the chart data before export.</span>
            </span>
          </label>
          <label className="block text-slate-300">
            Prepared by
            <input value={sharePrefs.author} onChange={(e) => setSharePrefs({ author: e.target.value })} placeholder="Your name (optional)" className="mt-1 w-full rounded-md border border-white/12 bg-ink-900 px-2 py-1 text-white outline-none focus:border-iri-400/50" />
          </label>
          <div className="text-[11px] leading-relaxed text-slate-500">One file, works offline, light and dark aware, print-ready. Includes each chart's question, SQL and data sample.</div>
        </div>
      )}
    </div>
  );
}

/** "Rebuild with Cortex Code": downloads a markdown build brief and copies the prompt to paste into Cortex Code. */
function RebuildButton({ d }: { d: Dashboard }) {
  const { sharePrefs, showToast } = useMesh();
  const [done, setDone] = useState<{ name: string; prompt: string; copied: boolean } | null>(null);
  const run = () => {
    const r = downloadCocoBrief(d, { author: sharePrefs.author });
    setDone({ ...r, copied: false });
    showToast({ text: `Downloaded ${r.name}`, tone: 'ok' });
    // Clipboard can stall on a permission prompt; never block the dialog on it.
    Promise.race([navigator.clipboard.writeText(r.prompt), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))])
      .then(() => setDone((x) => (x ? { ...x, copied: true } : x)))
      .catch(() => undefined);
  };
  return (
    <div className="relative">
      <button
        onClick={run}
        disabled={!d.cards.length}
        className="glass inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:border-violet/50 hover:text-white disabled:opacity-50"
        title="Download a build brief that Cortex Code can use to turn this dashboard into its own Snowflake app"
      >
        <Wand2 size={14} className="text-violet" /> Rebuild with Cortex Code
      </button>
      {done && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/55 p-6 backdrop-blur-sm" onClick={() => setDone(null)}>
        <div className="glass-strong w-[440px] max-w-full space-y-3 rounded-2xl p-5 text-[12.5px] text-slate-300 shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Cortex Code build brief">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-[15px] font-semibold text-white">
                <Wand2 size={16} className="text-violet" /> Your app build brief is ready
              </div>
              <div className="mt-0.5 text-[11.5px] text-slate-400">
                {d.cards.length} chart{d.cards.length === 1 ? '' : 's'}: questions, SQL, data samples, Vega-Lite specs, Snowflake objects, design system and checklist.
              </div>
            </div>
            <button onClick={() => setDone(null)} className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Close">
              <X size={14} />
            </button>
          </div>
          <ol className="list-decimal space-y-1.5 pl-4">
            <li>
              In Cortex Code, attach <span className="mono text-iri-200">{done.name}</span> from Downloads.
            </li>
            <li>Paste the prompt below{done.copied ? ' (already on your clipboard)' : ''}.</li>
            <li>Answer its few questions. It then builds the app on Snowflake from your existing semantic views and agent.</li>
          </ol>
          <div className="select-all rounded-lg border border-white/10 bg-black/30 p-2.5 text-[12px] leading-relaxed text-iri-100">{done.prompt}</div>
          <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(done.prompt);
                showToast({ text: 'Prompt copied', tone: 'ok' });
              } catch {
                showToast({ text: 'Copy failed; select the prompt text instead', tone: 'bad' });
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-violet/20 px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-violet/30"
          >
            <Copy size={12} /> Copy prompt
          </button>
          <button
            onClick={() => downloadCocoBrief(d, { author: sharePrefs.author })}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <Download size={12} /> Download again
          </button>
          </div>
        </div>
        </div>
      )}
    </div>
  );
}

export function DashboardStudio() {
  const { dashboards, activeDashboardId, setActiveDashboard, createDashboard, renameDashboard, deleteDashboard, send, chatView, setChatView } = useMesh();
  const d = dashboards.find((x) => x.id === activeDashboardId) ?? dashboards[0] ?? null;
  const docked = chatView.studio === 'panel';
  return (
    <div className="absolute inset-0 flex overflow-hidden">
      <div className="pointer-events-none fixed inset-0 grid-bg opacity-50" />
      <div className="relative flex min-w-0 flex-1 flex-col overflow-y-auto px-6 pb-16 pt-28">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <ExecViewSwitch />
          <div className="glass flex items-center gap-1 rounded-lg p-0.5">
            <select
              value={d?.id ?? ''}
              onChange={(e) => setActiveDashboard(e.target.value)}
              className="max-w-[240px] rounded-md bg-transparent px-2 py-1.5 text-[12.5px] font-semibold text-white outline-none [&>option]:bg-ink-900"
              aria-label="Dashboard"
            >
              {!d && <option value="">No dashboards yet</option>}
              {dashboards.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} ({x.cards.length})
                </option>
              ))}
            </select>
            <button onClick={() => createDashboard(window.prompt('Name the new dashboard', 'Board briefing') ?? undefined)} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="New dashboard">
              <Plus size={14} />
            </button>
            {d && (
              <>
                <button
                  onClick={() => {
                    const n = window.prompt('Rename dashboard', d.name);
                    if (n !== null) renameDashboard(d.id, n);
                  }}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                  title="Rename"
                >
                  <Pencil size={13} />
                </button>
                <button
                  onClick={() => window.confirm(`Delete "${d.name}" and its ${d.cards.length} chart(s)?`) && deleteDashboard(d.id)}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-bad/15 hover:text-bad"
                  title="Delete dashboard"
                >
                  <Trash2 size={13} />
                </button>
              </>
            )}
          </div>
          <div className="flex-1" />
          <div className="ml-auto flex items-center gap-2">
            {d && <RebuildButton d={d} />}
            {d && <ShareButton d={d} />}
          </div>
        </div>

        {!d || d.cards.length === 0 ? (
          <div className="glass mx-auto mt-6 max-w-[620px] rounded-2xl p-8 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-iri-300 to-iri-600 shadow-[0_0_30px_rgba(76,201,255,0.5)]">
              <Sparkles className="text-white" />
            </div>
            <div className="text-[18px] font-semibold text-white">Build a dashboard by asking questions</div>
            <p className="mx-auto mt-2 max-w-[460px] text-[13px] leading-relaxed text-slate-400">
              Ask Mesh in the panel on the right, or from the bubble on any tab. When a chart is worth keeping, click <span className="text-iri-200">Add to dashboard</span>. Then ask questions about the dashboard here, and press <span className="text-iri-200">Share</span> to download a polished HTML briefing.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {['Show ARPU by segment over time', 'Show total revenue and OEBITDA margin by quarter', 'How did vessel traffic and spoofing in the Strait of Hormuz change?'].map((q) => (
                <button
                  key={q}
                  onClick={() => {
                    if (chatView.studio === 'min') setChatView('studio', 'panel');
                    void send(q, 'studio');
                  }}
                  className="rounded-full border border-iri-400/25 bg-iri-500/[0.07] px-3 py-1.5 text-[12px] text-iri-100 hover:bg-iri-500/15"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          // With the chat minimized or popped out, the cards get the full width.
          <div className={clsx('grid grid-cols-1 gap-4 lg:grid-cols-2', !docked && '2xl:grid-cols-3')}>
            {d.cards.map((c, i) => (
              <Card key={c.id} d={d} c={c} index={i} />
            ))}
          </div>
        )}
      </div>
      {docked && (
        <aside className="glass-strong relative z-20 my-3 mr-3 mt-24 hidden w-[420px] shrink-0 flex-col overflow-hidden rounded-2xl md:flex">
          <ChatPanel scope="studio" view="panel" className="h-full" />
        </aside>
      )}
    </div>
  );
}
