import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import clsx from 'clsx';
import { useMesh } from '@/mesh/meshStore';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'violet' | 'gold' | 'muted';

export const TONE_HEX: Record<Tone, string> = {
  ok: '#23e5a0',
  warn: '#ffb648',
  bad: '#ff4d6a',
  info: '#4cc9ff',
  violet: '#9d7bff',
  gold: '#ffd36b',
  muted: '#8aa0c4',
};

/** Slide-in "learn more" drawer used by every tab when something is clicked. */
export function DetailPanel({
  open,
  onClose,
  title,
  subtitle,
  tone = 'info',
  badge,
  children,
  width = 400,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  tone?: Tone;
  badge?: ReactNode;
  children?: ReactNode;
  width?: number;
}) {
  // Tell Ask Mesh what is selected on screen ("this county", "this vessel") and keep the chat bubble clear of the drawer.
  const titleRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const mesh = useMesh.getState();
    mesh.setDrawerOpen(true);
    return () => {
      mesh.setDrawerOpen(false);
      mesh.setSelection(null);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const text = titleRef.current?.innerText?.trim() || null;
    if (text !== useMesh.getState().selection) useMesh.getState().setSelection(text);
  });
  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          key="detail"
          initial={{ x: width + 40, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: width + 40, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 260, damping: 30 }}
          className="glass-strong grad-border absolute bottom-4 right-4 top-4 z-40 flex flex-col overflow-hidden rounded-2xl"
          style={{ width }}
        >
          <div className="relative border-b border-white/10 px-5 pb-4 pt-5">
            <div className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, transparent, ${TONE_HEX[tone]}, transparent)` }} />
            <button onClick={onClose} className="absolute right-3 top-3 rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white" aria-label="Close">
              <X size={16} />
            </button>
            {badge && <div className="mb-2">{badge}</div>}
            <div ref={titleRef} className="pr-8 text-lg font-semibold leading-tight text-white">{title}</div>
            {subtitle && <div className="mt-1 text-[12.5px] text-slate-400">{subtitle}</div>}
          </div>
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">{children}</div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

export function Pill({ tone = 'info', children, pulse }: { tone?: Tone; children: ReactNode; pulse?: boolean }) {
  const c = TONE_HEX[tone];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider"
      style={{ color: c, background: `${c}1a`, border: `1px solid ${c}40` }}
    >
      <span className="relative inline-flex h-1.5 w-1.5">
        {pulse && <span className="pulse-ring absolute inset-0 rounded-full" style={{ background: c }} />}
        <span className="relative inline-block h-1.5 w-1.5 rounded-full" style={{ background: c }} />
      </span>
      {children}
    </span>
  );
}

export function Section({ title, children, right }: { title: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <div className="label">{title}</div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function MetricGrid({ items, cols = 2 }: { items: { label: string; value: ReactNode; unit?: string; tone?: Tone; hint?: string }[]; cols?: 2 | 3 }) {
  return (
    <div className={clsx('grid gap-2', cols === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
      {items.map((m) => (
        <div key={m.label} className="rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2" title={m.hint}>
          <div className="text-[10.5px] uppercase tracking-wider text-slate-400">{m.label}</div>
          <div className="mono mt-0.5 text-[17px] font-semibold" style={{ color: m.tone ? TONE_HEX[m.tone] : '#f1f6ff' }}>
            {m.value}
            {m.unit && <span className="ml-1 text-[11px] font-normal text-slate-400">{m.unit}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <div className="divide-y divide-white/5 rounded-lg border border-white/8 bg-white/[0.02]">
      {rows.map(([k, v], i) => (
        <div key={i} className="flex items-start justify-between gap-4 px-3 py-1.5 text-[12.5px]">
          <span className="text-slate-400">{k}</span>
          <span className="mono text-right text-slate-100">{v}</span>
        </div>
      ))}
    </div>
  );
}

export function HealthBar({ label, value, sub, onClick, active }: { label: string; value: number; sub?: string; onClick?: () => void; active?: boolean }) {
  const tone: Tone = value >= 80 ? 'ok' : value >= 60 ? 'warn' : 'bad';
  const c = TONE_HEX[tone];
  return (
    <button
      onClick={onClick}
      className={clsx('group w-full rounded-md px-2 py-1.5 text-left transition', onClick && 'hover:bg-white/5', active && 'bg-white/8')}
    >
      <div className="flex items-center justify-between text-[12px]">
        <span className="text-slate-200">{label}</span>
        <span className="mono" style={{ color: c }}>
          {value.toFixed(0)}
          {sub && <span className="ml-1.5 text-[10.5px] text-slate-400">{sub}</span>}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/8">
        <div className="h-full rounded-full transition-all" style={{ width: `${value}%`, background: `linear-gradient(90deg, ${c}88, ${c})`, boxShadow: `0 0 10px ${c}80` }} />
      </div>
    </button>
  );
}

export function Callout({ tone = 'info', icon, title, children }: { tone?: Tone; icon?: ReactNode; title: ReactNode; children: ReactNode }) {
  const c = TONE_HEX[tone];
  return (
    <div className="rounded-lg px-3 py-2.5 text-[12.5px] leading-relaxed" style={{ background: `${c}10`, border: `1px solid ${c}33` }}>
      <div className="mb-0.5 flex items-center gap-1.5 font-semibold" style={{ color: c }}>
        {icon}
        {title}
      </div>
      <div className="text-slate-300">{children}</div>
    </div>
  );
}
