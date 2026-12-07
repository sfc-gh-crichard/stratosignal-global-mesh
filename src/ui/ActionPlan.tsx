import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown, ClipboardCheck, X } from 'lucide-react';

export interface PlanItem {
  who: string;
  title: string;
  detail: string;
  /** Optional one-click follow-through, e.g. "Recycle to Thu". */
  action?: { label: string; onClick: () => void };
}

const WHO: Record<string, string> = {
  Responders: '#ff4d6a',
  Carriers: '#4cc9ff',
  StratoSignal: '#ffd36b',
  'Launch ops': '#9d7bff',
  SNOC: '#23e5c8',
  Regulatory: '#e07bff',
  Product: '#23e5a0',
  Sales: '#8fe3ff',
  Partners: '#4cc9ff',
};

/**
 * "What to do about it" card shown after a simulation finishes: a one-line result and a few numbered actions, each
 * tagged with who acts. Click a step to expand its reasoning. Re-opens on every new run (runKey).
 */
export function ActionPlan({ headline, items, runKey, className, onClose }: { headline: string; items: PlanItem[]; runKey: number | string; className?: string; onClose?: () => void }) {
  const [open, setOpen] = useState<number | null>(0);
  useEffect(() => setOpen(0), [runKey]);
  return (
    <div data-action-plan className={clsx('glass animate-[plan-in_.35s_ease-out] rounded-xl border border-gold/25 p-3', className)}>
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <div>
          <div className="label flex items-center gap-1.5 text-gold">
            <ClipboardCheck size={12} /> What to do about it
          </div>
          <div className="mt-0.5 text-[12.5px] font-semibold leading-snug text-white">{headline}</div>
        </div>
        {onClose && (
          <button onClick={onClose} className="rounded p-0.5 text-slate-500 hover:bg-white/5 hover:text-slate-300" title="Hide">
            <X size={13} />
          </button>
        )}
      </div>
      <ol className="space-y-1">
        {items.map((it, i) => (
          <li key={i}>
            <button onClick={() => setOpen(open === i ? null : i)} className="flex w-full items-start gap-2 rounded-md bg-white/[0.03] px-2 py-1.5 text-left hover:bg-white/[0.06]">
              <span className="mono mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/10 text-[9.5px] font-semibold text-white">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="mr-1.5 inline-block rounded px-1 py-px text-[8.5px] font-semibold uppercase tracking-wider" style={{ color: WHO[it.who] ?? '#b9cdf0', background: `${WHO[it.who] ?? '#b9cdf0'}1f` }}>
                  {it.who}
                </span>
                <span className="text-[11.5px] font-medium leading-snug text-slate-100">{it.title}</span>
                {open === i && <span className="mt-1 block text-[10.5px] leading-snug text-slate-400">{it.detail}</span>}
              </span>
              <ChevronDown size={12} className={clsx('mt-0.5 shrink-0 text-slate-500 transition', open === i && 'rotate-180')} />
            </button>
            {it.action && (
              <button onClick={it.action.onClick} className="ml-8 mt-1 rounded-md bg-gold/15 px-2 py-1 text-[10.5px] font-semibold text-gold hover:bg-gold/25">
                {it.action.label}
              </button>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
