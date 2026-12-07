import { useEffect, useRef, type ReactNode } from 'react';
import { animate } from 'motion/react';
import clsx from 'clsx';

/** Animated count-up number. */
export function Ticker({ value, format = (v) => Math.round(v).toLocaleString('en-US'), duration = 1.4 }: { value: number; format?: (v: number) => string; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(0);
  useEffect(() => {
    const from = prev.current;
    prev.current = value;
    const c = animate(from, value, {
      duration,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        if (ref.current) ref.current.textContent = format(v);
      },
    });
    return () => c.stop();
  }, [value, duration, format]);
  return <span ref={ref}>{format(0)}</span>;
}

export function Panel({ title, right, children, className, bodyClass }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <div className={clsx('glass flex flex-col rounded-xl', className)}>
      {(title || right) && (
        <div className="flex items-center justify-between gap-2 px-3.5 pt-3">
          <div className="label">{title}</div>
          {right}
        </div>
      )}
      <div className={clsx('min-h-0 flex-1 p-3', bodyClass)}>{children}</div>
    </div>
  );
}

export function Kpi({
  label,
  value,
  format,
  sub,
  tone = '#4cc9ff',
  onClick,
  icon,
}: {
  label: string;
  value: number;
  format?: (v: number) => string;
  sub?: ReactNode;
  tone?: string;
  onClick?: () => void;
  icon?: ReactNode;
}) {
  return (
    <button onClick={onClick} className={clsx('glass group relative overflow-hidden rounded-xl px-4 py-3 text-left transition', onClick && 'hover:-translate-y-0.5 hover:border-iri-400/40')}>
      <div className="absolute -right-6 -top-6 h-20 w-20 rounded-full opacity-25 blur-2xl transition group-hover:opacity-50" style={{ background: tone }} />
      <div className="label flex items-center gap-1.5">
        {icon}
        {label}
      </div>
      <div className="mono mt-1 text-[26px] font-semibold leading-none text-white" style={{ textShadow: `0 0 22px ${tone}66` }}>
        <Ticker value={value} format={format} />
      </div>
      {sub && <div className="mt-1.5 text-[11.5px] text-slate-400">{sub}</div>}
    </button>
  );
}

export function Segmented<T extends string>({ value, onChange, options, size = 'sm' }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; title?: string }[]; size?: 'sm' | 'xs' }) {
  return (
    <div className="glass inline-flex rounded-lg p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={clsx(
            'rounded-md font-medium transition',
            size === 'sm' ? 'px-3 py-1.5 text-[12px]' : 'px-2 py-1 text-[11px]',
            value === o.value ? 'bg-iri-500/20 text-iri-200 shadow-[inset_0_0_0_1px_rgba(76,201,255,0.35)]' : 'text-slate-400 hover:text-slate-200',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label, color = '#4cc9ff' }: { on: boolean; onChange: (v: boolean) => void; label: ReactNode; color?: string }) {
  return (
    <button onClick={() => onChange(!on)} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-[12px] text-slate-300 transition hover:bg-white/5">
      <span className="relative inline-flex h-4 w-7 items-center rounded-full transition" style={{ background: on ? `${color}55` : 'rgba(255,255,255,0.1)' }}>
        <span className="absolute h-3 w-3 rounded-full bg-white transition-all" style={{ left: on ? 14 : 2, boxShadow: on ? `0 0 8px ${color}` : undefined }} />
      </span>
      {label}
    </button>
  );
}

export function Legend({ items }: { items: { color: string; label: ReactNode }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
      {items.map((i, k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: i.color, boxShadow: `0 0 6px ${i.color}` }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

export function Loading({ label = 'Loading data' }: { label?: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="flex items-center gap-3 text-[13px] text-slate-400">
        <span className="relative flex h-3 w-3">
          <span className="pulse-ring absolute inset-0 rounded-full bg-iri-400" />
          <span className="relative h-3 w-3 rounded-full bg-iri-400" />
        </span>
        {label}…
      </div>
    </div>
  );
}

/**
 * Compact labelled range slider. `marker` is a reference value (e.g. the forecast for the picked day): it is drawn as a
 * tick, and the badge says Forecast while the value still matches it, Manual once dragged away.
 */
export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
  format = (v) => String(Math.round(v * 10) / 10),
  color = '#4cc9ff',
  marker,
  hint,
}: {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  color?: string;
  marker?: number | null;
  hint?: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  const mk = marker === null || marker === undefined ? null : ((Math.min(max, Math.max(min, marker)) - min) / (max - min)) * 100;
  const fromForecast = marker !== null && marker !== undefined && Math.abs(marker - value) < step / 2 + 1e-9;
  return (
    <label className="block select-none py-1" title={hint}>
      <div className="flex items-center justify-between text-[11.5px]">
        <span className="text-slate-300">{label}</span>
        <span className="flex items-center gap-1.5">
          {mk !== null && (
            <span
              className="inline-block h-1.5 w-1.5 rounded-full"
              title={fromForecast ? 'From the forecast' : `Manual — forecast is ${format(marker!)}${unit ?? ''}`}
              style={{ background: fromForecast ? '#4cc9ff' : '#ffd36b', boxShadow: `0 0 6px ${fromForecast ? '#4cc9ff' : '#ffd36b'}` }}
            />
          )}
          <span className="mono text-[12px] font-semibold text-white">
            {format(value)}
            {unit && <span className="ml-0.5 text-[10px] font-normal text-slate-400">{unit}</span>}
          </span>
        </span>
      </div>
      <div className="relative mt-1 h-4">
        <div className="absolute inset-x-0 top-[7px] h-[3px] rounded-full bg-white/10" />
        <div className="absolute left-0 top-[7px] h-[3px] rounded-full" style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${color}66, ${color})`, boxShadow: `0 0 8px ${color}88` }} />
        {mk !== null && <div className="absolute top-[3px] h-[11px] w-[2px] -translate-x-1/2 rounded bg-iri-200/70" style={{ left: `${mk}%` }} />}
        <div className="pointer-events-none absolute top-[2px] h-3 w-3 -translate-x-1/2 rounded-full border-2 bg-ink-900" style={{ left: `${pct}%`, borderColor: color, boxShadow: `0 0 8px ${color}` }} />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute inset-0 h-4 w-full cursor-pointer opacity-0"
        />
      </div>
    </label>
  );
}

/** Grid of preset buttons (launch sites, landfall cities, faults). */
export function PresetPicker<T extends string>({
  value,
  onChange,
  options,
  cols = 3,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; sub?: ReactNode; title?: string }[];
  cols?: 2 | 3 | 5;
}) {
  return (
    <div className={clsx('grid gap-1', cols === 5 ? 'grid-cols-5' : cols === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
      {options.map((o) => (
        <button
          key={o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={clsx(
            'rounded-md px-1.5 py-1 text-left transition',
            value === o.value ? 'bg-iri-500/20 text-iri-100 shadow-[inset_0_0_0_1px_rgba(76,201,255,0.45)]' : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]',
          )}
        >
          <div className="truncate text-[11px] font-semibold leading-tight">{o.label}</div>
          {o.sub && <div className="truncate text-[9.5px] leading-tight text-slate-500">{o.sub}</div>}
        </button>
      ))}
    </div>
  );
}
