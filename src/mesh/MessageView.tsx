import { createContext, lazy, memo, Suspense, useContext, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import clsx from 'clsx';
import { Check, ChevronDown, Code2, Copy, Database, FileText, Globe2, LayoutDashboard, Loader2, Mail, Plus, RotateCcw, TriangleAlert } from 'lucide-react';
import { VegaChart } from './VegaChart';
import { geoColumns } from './geoColumns';
import { useMesh } from './meshStore';

// deck.gl + h3-js (~1 MB) load only when someone clicks "Map it", not with the chat panel on every page.
const LazyMiniMap = lazy(() => import('./MiniMap'));
function MiniMap(props: { rows: Record<string, unknown>[]; columns: string[]; height?: number }) {
  return (
    <Suspense fallback={<div className="flex items-center justify-center rounded-lg border border-white/10 text-[11px] text-slate-500" style={{ height: props.height ?? 260 }}><Loader2 size={13} className="mr-1.5 animate-spin" /> Loading map</div>}>
      <LazyMiniMap {...props} />
    </Suspense>
  );
}
import { dataClassesFor } from './agentClient';
import type { DataClass, MeshChart, MeshMessage, MeshTable } from './types';

export const DC_STYLE: Record<DataClass, { label: string; color: string }> = {
  REPORTED: { label: 'Reported', color: '#ffd36b' },
  MARKETPLACE: { label: 'Marketplace', color: '#29b5e8' },
  SYNTHETIC: { label: 'Synthetic', color: '#9d7bff' },
  FORECAST: { label: 'Forecast', color: '#23e5c8' },
};

export function DataClassBadges({ classes }: { classes: DataClass[] }) {
  if (!classes.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {classes.map((c) => (
        <span key={c} className="rounded-full px-1.5 py-[1px] text-[9.5px] font-bold uppercase tracking-wider" style={{ color: DC_STYLE[c].color, border: `1px solid ${DC_STYLE[c].color}55`, background: `${DC_STYLE[c].color}12` }}>
          {DC_STYLE[c].label}
        </span>
      ))}
    </span>
  );
}

function SqlBlock({ sql }: { sql: string }) {
  return <pre className="mono max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-white/8 bg-black/30 p-2.5 text-[10.5px] leading-relaxed text-iri-200">{sql}</pre>;
}

function AddToDashboard({ chart, msg, question }: { chart: MeshChart; msg: MeshMessage; question: string }) {
  const { dashboards, activeDashboardId, addChart, createDashboard } = useMesh();
  const [menu, setMenu] = useState(false);
  const [added, setAdded] = useState(false);
  const target = dashboards.find((d) => d.id === activeDashboardId) ?? dashboards[0];
  const add = (id?: string) => {
    addChart(chart, msg, question, id);
    setAdded(true);
    setMenu(false);
    setTimeout(() => setAdded(false), 2500);
  };
  return (
    <div className="relative inline-flex">
      <button
        onClick={() => add(target?.id)}
        className="inline-flex items-center gap-1.5 rounded-l-md bg-iri-500/20 px-2.5 py-1 text-[11.5px] font-semibold text-iri-100 shadow-[inset_0_0_0_1px_rgba(76,201,255,0.4)] transition hover:bg-iri-500/30"
        title={target ? `Add to ${target.name}` : 'Create a dashboard and add this chart'}
      >
        {added ? <Check size={13} /> : <LayoutDashboard size={13} />}
        {added ? 'Added' : `Add to ${target ? target.name : 'dashboard'}`}
      </button>
      <button onClick={() => setMenu((v) => !v)} className="rounded-r-md border-l border-iri-400/30 bg-iri-500/20 px-1.5 text-iri-100 shadow-[inset_0_0_0_1px_rgba(76,201,255,0.4)] hover:bg-iri-500/30" aria-label="Choose dashboard">
        <ChevronDown size={13} />
      </button>
      {menu && (
        <div className="glass-strong absolute bottom-full left-0 z-20 mb-1 min-w-[220px] rounded-lg p-1 text-[12px]">
          {dashboards.map((d) => (
            <button key={d.id} onClick={() => add(d.id)} className="flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/8">
              <span className="truncate">{d.name}</span>
              <span className="text-[10.5px] text-slate-500">{d.cards.length}</span>
            </button>
          ))}
          <button
            onClick={() => {
              const name = window.prompt('Name the new dashboard', 'Board briefing');
              if (name === null) return;
              add(createDashboard(name));
            }}
            className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-iri-200 hover:bg-white/8"
          >
            <Plus size={12} /> New dashboard…
          </button>
        </div>
      )}
    </div>
  );
}

/** Set by ChatPanel: the pop-out has room for taller charts and maps. */
export const ChatRoomy = createContext(false);

function ChartBlock({ chart, msg, question }: { chart: MeshChart; msg: MeshMessage; question: string }) {
  const roomy = useContext(ChatRoomy);
  const [showSql, setShowSql] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const values: Record<string, unknown>[] = Array.isArray(chart.spec?.data?.values) ? chart.spec.data.values : [];
  const cols = values.length ? Object.keys(values[0]) : [];
  const geo = cols.length ? geoColumns(cols) : null;
  const classes = dataClassesFor(`${chart.title} ${msg.sources ?? ''}`, chart.sql);
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.025] p-2.5">
      <div className="mb-1 flex items-center justify-between gap-2 px-0.5">
        <DataClassBadges classes={classes} />
      </div>
      {showMap && geo ? <MiniMap rows={values} columns={cols} height={roomy ? 420 : 260} /> : <VegaChart spec={chart.spec} height={roomy ? 360 : 230} />}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <AddToDashboard chart={chart} msg={msg} question={question} />
        {chart.sql && (
          <button onClick={() => setShowSql((v) => !v)} className={clsx('inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition', showSql ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200')}>
            <Code2 size={12} /> SQL
          </button>
        )}
        {geo && (
          <button onClick={() => setShowMap((v) => !v)} className={clsx('inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition', showMap ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200')}>
            <Globe2 size={12} /> {showMap ? 'Chart' : 'Map it'}
          </button>
        )}
      </div>
      {showSql && chart.sql && <div className="mt-2"><SqlBlock sql={chart.sql} /></div>}
    </div>
  );
}

function TableBlock({ t }: { t: MeshTable }) {
  const [open, setOpen] = useState(false);
  const [map, setMap] = useState(false);
  const geo = geoColumns(t.columns);
  return (
    <div className="rounded-lg border border-white/8 bg-white/[0.02]">
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-slate-300 hover:text-white">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Database size={12} className="shrink-0 text-iri-300" />
          <span className="truncate">{t.title ?? 'Query result'}</span>
          <span className="shrink-0 text-slate-500">· {t.rows.length} rows</span>
        </span>
        <ChevronDown size={13} className={clsx('shrink-0 transition', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-2 border-t border-white/8 p-2">
          {geo && (
            <button onClick={() => setMap((v) => !v)} className="inline-flex items-center gap-1 rounded-md bg-iri-500/15 px-2 py-1 text-[11px] text-iri-100 hover:bg-iri-500/25">
              <Globe2 size={12} /> {map ? 'Hide map' : 'Map these results'}
            </button>
          )}
          {map && geo && <MiniMap rows={t.rows} columns={t.columns} />}
          <div className="max-h-56 overflow-auto">
            <table className="w-full text-[10.5px]">
              <thead className="sticky top-0 bg-ink-850">
                <tr>{t.columns.map((c) => <th key={c} className="whitespace-nowrap px-1.5 py-1 text-left font-semibold text-slate-400">{c}</th>)}</tr>
              </thead>
              <tbody>
                {t.rows.slice(0, 200).map((r, i) => (
                  <tr key={i} className="border-t border-white/5">
                    {t.columns.map((c) => <td key={c} className="mono whitespace-nowrap px-1.5 py-0.5 text-slate-200">{r[c] === null ? '—' : String(r[c])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {t.sql && <SqlBlock sql={t.sql} />}
        </div>
      )}
    </div>
  );
}

const md = {
  a: ({ href, children }: { href?: string; children?: ReactNode }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-iri-300 underline decoration-iri-400/40 underline-offset-2 hover:text-iri-200">
      {children}
    </a>
  ),
  table: ({ children }: { children?: ReactNode }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-white/10">
      <table className="w-full text-[11.5px]">{children}</table>
    </div>
  ),
  th: ({ children }: { children?: ReactNode }) => <th className="border-b border-white/10 bg-white/[0.04] px-2 py-1 text-left font-semibold text-slate-300">{children}</th>,
  td: ({ children }: { children?: ReactNode }) => <td className="border-b border-white/5 px-2 py-1 text-slate-200">{children}</td>,
};

export const MessageView = memo(function MessageView({ msg, question, onFollowUp, onRetry }: { msg: MeshMessage; question: string; onFollowUp: (q: string) => void; onRetry?: () => void }) {
  const steps = useMemo(() => {
    const seen = new Map<string, MeshMessage['steps'][number]>();
    for (const s of msg.steps) if (s.type !== 'server_skill') seen.set(s.label, s);
    return [...seen.values()];
  }, [msg.steps]);

  if (msg.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-1">
        {msg.contextLabel && <div className="text-[10px] uppercase tracking-wider text-slate-500">{msg.contextLabel}</div>}
        <div className="max-w-[88%] rounded-2xl rounded-br-md bg-iri-600/35 px-3.5 py-2 text-[13px] leading-relaxed text-white shadow-[inset_0_0_0_1px_rgba(76,201,255,0.25)]">{msg.text}</div>
      </div>
    );
  }

  const streaming = msg.status === 'streaming';
  return (
    <div className="space-y-2.5">
      {(streaming || steps.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {steps.map((s) => (
            <span key={s.id} className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px]', s.status === 'error' ? 'bg-warn/10 text-warn' : s.status === 'done' ? 'bg-white/[0.05] text-slate-400' : 'bg-iri-500/15 text-iri-200')}>
              {s.status === 'running' ? <Loader2 size={10} className="animate-spin" /> : s.status === 'done' ? <Check size={10} /> : <RotateCcw size={10} />}
              {s.label}
              {s.status === 'error' && ' · retried'}
            </span>
          ))}
          {streaming && (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
              <span className="relative flex h-2 w-2">
                <span className="pulse-ring absolute inset-0 rounded-full bg-iri-400" />
                <span className="relative h-2 w-2 rounded-full bg-iri-400" />
              </span>
              {msg.statusText || 'Thinking'}…
            </span>
          )}
        </div>
      )}

      {msg.text && (
        <div className="mesh-md text-[13px] leading-relaxed text-slate-200">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={md}>
            {msg.text}
          </ReactMarkdown>
        </div>
      )}

      {msg.charts.map((c) => (
        <ChartBlock key={c.id} chart={c} msg={msg} question={question} />
      ))}

      {msg.tables.length > 0 && !streaming && (
        <div className="space-y-1.5">
          {msg.tables.map((t) => (
            <TableBlock key={t.id} t={t} />
          ))}
        </div>
      )}

      {(msg.sources || msg.citations.length > 0) && !streaming && (
        <div className="space-y-1 rounded-lg border border-white/8 bg-white/[0.02] px-2.5 py-2 text-[11px]">
          {msg.sources && (
            <div className="text-slate-400">
              <span className="font-semibold text-slate-300">Sources: </span>
              {msg.sources}
            </div>
          )}
          {msg.citations.slice(0, 6).map((c) => (
            <div key={c.title + (c.url ?? '')} className="flex items-start gap-1.5 text-slate-400" title={c.snippet}>
              <FileText size={11} className="mt-[2px] shrink-0 text-iri-300" />
              {c.url ? (
                <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-iri-200 hover:underline">
                  {c.title}
                </a>
              ) : (
                <span className="text-slate-300">{c.title}</span>
              )}
              {c.synthetic && <DataClassBadges classes={['SYNTHETIC']} />}
            </div>
          ))}
        </div>
      )}

      {msg.status === 'error' && (
        <div className="flex items-start gap-2 rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-[12px] text-slate-200">
          <TriangleAlert size={14} className="mt-0.5 shrink-0 text-bad" />
          <div className="flex-1">
            <div>Ask Mesh couldn't finish this answer.</div>
            <div className="mt-0.5 text-[11px] text-slate-400">{msg.error}</div>
          </div>
          {onRetry && (
            <button onClick={onRetry} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[11px] hover:bg-white/15">
              <RotateCcw size={11} /> Retry
            </button>
          )}
        </div>
      )}
      {msg.status === 'cancelled' && <div className="text-[11px] italic text-slate-500">Stopped.</div>}

      {msg.followUps.length > 0 && !streaming && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {msg.followUps.slice(0, 3).map((q) => (
            <button key={q} onClick={() => onFollowUp(q)} className="rounded-full border border-iri-400/25 bg-iri-500/[0.07] px-2.5 py-1 text-left text-[11.5px] text-iri-100 transition hover:border-iri-400/50 hover:bg-iri-500/15">
              {q}
            </button>
          ))}
        </div>
      )}
      {msg.status === 'done' && msg.text ? (
        <div className="flex items-center gap-1 text-[10px] text-slate-600">
          <AnswerActions msg={msg} />
          {msg.durationMs ? <span className="ml-auto">Answered in {(msg.durationMs / 1000).toFixed(1)}s · Snowflake Cortex Agent</span> : null}
        </div>
      ) : null}
    </div>
  );
});

/** Markdown to readable plain text for clipboard / email bodies. */
function plainText(md: string) {
  return md
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|\s)\*(.+?)\*/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .trim();
}

/** Copy and Email (mailto) for any answer. Nothing is sent automatically; Email opens the user's mail app. */
function AnswerActions({ msg }: { msg: MeshMessage }) {
  const [copied, setCopied] = useState(false);
  const text = plainText(msg.text);
  // A drafted note usually starts with "Subject: ..."; use it for the email subject.
  const subj = text.match(/^\s*Subject:\s*(.+)$/im)?.[1]?.trim();
  const body = `${subj ? text.replace(/^\s*Subject:.*$/im, '').trim() : text}${msg.sources ? `\n\nSources: ${msg.sources}` : ''}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked: the text is still selectable in the panel */
    }
  };
  const mail = `mailto:?subject=${encodeURIComponent(subj ?? 'Global Mesh: Ask Mesh findings')}&body=${encodeURIComponent(body.slice(0, 1800))}`;
  return (
    <>
      <button onClick={copy} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 hover:bg-white/10 hover:text-slate-200" title="Copy answer">
        {copied ? <Check size={11} className="text-ok" /> : <Copy size={11} />} {copied ? 'Copied' : 'Copy'}
      </button>
      <a href={mail} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 hover:bg-white/10 hover:text-slate-200" title="Open in your mail app (nothing is sent automatically)">
        <Mail size={11} /> Email
      </a>
    </>
  );
}
