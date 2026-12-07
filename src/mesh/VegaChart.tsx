import { useEffect, useRef, useState } from 'react';
import type { Result } from 'vega-embed';
import { embedChart } from './vega';
import type { VegaSpec } from './types';

/**
 * Renders an agent-generated Vega-Lite spec in the Global Mesh theme. Width is measured here and passed as pixels:
 * Vega's own "container" sizing mis-fits layered dual-axis charts after a reflow.
 */
export function VegaChart({ spec, height = 240, className, hideTitle = false }: { spec: VegaSpec; height?: number; className?: string; hideTitle?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let t = 0;
    const ro = new ResizeObserver((entries) => {
      const w = Math.floor(entries[0].contentRect.width);
      window.clearTimeout(t);
      t = window.setTimeout(() => setWidth((prev) => (Math.abs(prev - w) > 4 ? w : prev)), 80);
    });
    ro.observe(el);
    return () => {
      window.clearTimeout(t);
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!target.current || width < 40) return;
    let result: Result | null = null;
    let alive = true;
    setErr(null);
    embedChart(target.current, spec, width, height, hideTitle)
      .then((r) => {
        if (alive) result = r;
        else r.finalize();
      })
      .catch((e) => alive && setErr(String(e?.message ?? e)));
    return () => {
      alive = false;
      result?.finalize();
    };
  }, [spec, height, width, hideTitle]);

  return (
    <div ref={wrap} className={className} style={{ width: '100%', minHeight: height }}>
      {err ? <div className="rounded-lg border border-bad/30 bg-bad/5 px-3 py-2 text-[12px] text-slate-300">This chart could not be rendered: {err}</div> : <div ref={target} />}
    </div>
  );
}
