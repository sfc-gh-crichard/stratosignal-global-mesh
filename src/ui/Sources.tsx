import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Database, Orbit, FileText, FlaskConical, ExternalLink, Snowflake } from 'lucide-react';
import { SOURCES, type DataSource, type SourceKind } from '@/data/sources';

const KIND_STYLE: Record<SourceKind, { color: string; label: string; icon: ReactNode }> = {
  marketplace: { color: '#29b5e8', label: 'Snowflake Marketplace', icon: <Snowflake size={12} /> },
  real: { color: '#23e5a0', label: 'Real data', icon: <Orbit size={12} /> },
  public: { color: '#ffd36b', label: 'Public record', icon: <FileText size={12} /> },
  simulated: { color: '#9d7bff', label: 'Simulated', icon: <FlaskConical size={12} /> },
};

export function SourceChip({ id }: { id: string }) {
  const s = SOURCES[id];
  const [open, setOpen] = useState(false);
  if (!s) return null;
  const k = KIND_STYLE[s.kind];
  return (
    <div className="relative" onMouseLeave={() => setOpen(false)}>
      <button
        onClick={() => setOpen((o) => !o)}
        onMouseEnter={() => setOpen(true)}
        className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition hover:brightness-125"
        style={{ color: k.color, background: `${k.color}14`, border: `1px solid ${k.color}45` }}
      >
        {k.icon}
        {s.kind === 'marketplace' ? `Marketplace · ${s.short}` : s.short}
      </button>
      <AnimatePresence>{open && <SourcePopover s={s} />}</AnimatePresence>
    </div>
  );
}

function SourcePopover({ s }: { s: DataSource }) {
  const k = KIND_STYLE[s.kind];
  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.15 }}
      className="glass-strong absolute right-0 top-full z-50 mt-2 w-[360px] rounded-xl p-4 text-[12.5px]"
    >
      <div className="mb-1 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-widest" style={{ color: k.color }}>
        {k.icon} {k.label}
      </div>
      <div className="text-[14px] font-semibold text-white">{s.name}</div>
      <div className="text-slate-400">{s.provider}</div>
      <div className="mt-3 space-y-1.5 text-slate-300">
        {s.rows && (
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Volume</span>
            <span className="mono text-right">{s.rows}</span>
          </div>
        )}
        {s.snapshot && (
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Snapshot</span>
            <span className="mono text-right">{s.snapshot}</span>
          </div>
        )}
        {s.listing && (
          <>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">In account as</span>
              <span className="mono text-right text-snow">{s.listing.database}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Listing</span>
              <span className="mono text-right">{s.listing.globalName}</span>
            </div>
          </>
        )}
        {s.license && (
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">License</span>
            <span className="text-right">{s.license}</span>
          </div>
        )}
      </div>
      <div className="mt-3 rounded-lg bg-white/[0.04] p-2.5 text-slate-300">{s.howUsed}</div>
      {s.kind === 'marketplace' && (
        <div className="mt-3 text-[11.5px] leading-relaxed text-slate-400">
          Mounted instantly from the Snowflake Marketplace as a live, zero-copy shared database — no pipelines, no file transfers. Joined and aggregated in place with Snowflake SQL.
        </div>
      )}
      {s.listing && (
        <a href={s.listing.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11.5px] text-snow hover:underline">
          View listing <ExternalLink size={11} />
        </a>
      )}
    </motion.div>
  );
}

/** Prominent in-tab card calling out that a visual is powered by Snowflake Marketplace data. */
export function MarketplaceCallout({ ids, note, compact }: { ids: string[]; note?: ReactNode; compact?: boolean }) {
  const list = ids.map((i) => SOURCES[i]).filter(Boolean);
  return (
    <div className="glass grad-border relative overflow-hidden rounded-xl p-3">
      <div className="border-beam absolute inset-x-0 top-0 h-[2px] opacity-80" />
      <div className="flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-snow/15 text-snow">
          <Snowflake size={16} />
        </div>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-snow">Powered by Snowflake Marketplace</div>
          <div className="text-[12.5px] font-semibold text-white">{list.map((s) => s.provider.split(' (')[0]).join(' + ')}</div>
        </div>
      </div>
      {!compact && (
        <div className="mt-2.5 space-y-2">
          {list.map((s) => (
            <div key={s.id} className="rounded-lg border border-white/8 bg-white/[0.03] px-2.5 py-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-slate-100">
                <Database size={12} className="text-snow" /> {s.listing?.title}
              </div>
              <div className="mono mt-0.5 text-[10.5px] text-slate-400">
                {s.listing?.database} · {s.rows}
              </div>
            </div>
          ))}
          {note && <div className="text-[11.5px] leading-relaxed text-slate-400">{note}</div>}
        </div>
      )}
    </div>
  );
}

export function SimBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-violet/40 bg-violet/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-violet">
      <FlaskConical size={10} /> Simulated
    </span>
  );
}
