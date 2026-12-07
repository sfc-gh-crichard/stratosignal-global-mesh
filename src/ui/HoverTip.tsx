import { create } from 'zustand';
import { useEffect, useRef, type ReactNode } from 'react';

interface TipState {
  content: ReactNode | null;
  set: (c: ReactNode | null) => void;
}

export const useTip = create<TipState>((set) => ({ content: null, set: (content) => set({ content }) }));

export const showTip = (c: ReactNode | null) => useTip.getState().set(c);
export const hideTip = () => useTip.getState().set(null);

const mouse = { x: 0, y: 0 };
if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointermove',
    (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    },
    { passive: true },
  );
}

/** A single global hover tooltip that follows the cursor. Any visualization can call showTip(). */
export function HoverTipLayer() {
  const content = useTip((s) => s.content);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = ref.current;
      if (el) {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        let x = mouse.x + 16;
        let y = mouse.y + 16;
        if (x + w > window.innerWidth - 8) x = mouse.x - w - 16;
        if (y + h > window.innerHeight - 8) y = mouse.y - h - 16;
        el.style.transform = `translate(${x}px, ${y}px)`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div
      ref={ref}
      className="pointer-events-none fixed left-0 top-0 z-[100] max-w-[320px]"
      style={{ opacity: content ? 1 : 0, transition: 'opacity 120ms' }}
    >
      {content && <div className="glass-strong rounded-lg px-3 py-2 text-[12px] leading-snug text-slate-100">{content}</div>}
    </div>
  );
}

/** Standard tooltip body: title + key/value rows. */
export function TipBody({ title, rows, accent, foot }: { title: ReactNode; rows?: [ReactNode, ReactNode][]; accent?: string; foot?: ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-2 font-semibold text-white">
        {accent && <span className="inline-block h-2 w-2 rounded-full" style={{ background: accent, boxShadow: `0 0 8px ${accent}` }} />}
        {title}
      </div>
      {rows && (
        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          {rows.map(([k, v], i) => (
            <div key={i} className="contents">
              <span className="text-slate-400">{k}</span>
              <span className="mono text-right text-slate-100">{v}</span>
            </div>
          ))}
        </div>
      )}
      {foot && <div className="mt-1.5 border-t border-white/10 pt-1.5 text-[11px] text-iri-300">{foot}</div>}
    </div>
  );
}
