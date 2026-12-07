import { Suspense, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Snowflake, Orbit, FlaskConical } from 'lucide-react';
import { SpaceCanvas, Earth } from '@/engines/globe/Globe';
import { Constellation } from '@/engines/globe/Constellation';
import { simClock, useStratoSignal } from '@/engines/orbits';
import { TABS } from '@/app/tabs';
import { useApp } from '@/app/store';
import { SOURCES } from '@/data/sources';
import { Ticker } from '@/ui/kit';

export default function LaunchpadTab() {
  const data = useStratoSignal();
  const reveal = useRef(0);
  const [planes, setPlanes] = useState(0);
  const setTab = useApp((s) => s.setTab);

  useEffect(() => {
    simClock.t = Date.now();
    simClock.speed = 40;
    simClock.paused = false;
    reveal.current = 0;
    let raf = 0;
    const start = performance.now() + 900;
    const tick = (now: number) => {
      reveal.current = Math.max(0, Math.min(6.6, ((now - start) / 1000) * 1.1));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const ui = setInterval(() => setPlanes(Math.min(6, Math.floor(reveal.current))), 120);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(ui);
    };
  }, []);

  const cards = TABS.filter((t) => t.id !== 'launchpad');

  return (
    <div className="absolute inset-0">
      <div className="absolute inset-0">
        <SpaceCanvas camera={[2.6, 1.0, 2.4]} autoRotate bloom={1.2} shift={0.16}>
          <Suspense fallback={null}>
            <Earth />
          </Suspense>
          {data && <Constellation data={data} revealRef={reveal} showOrbits showLinks showFootprints={false} />}
        </SpaceCanvas>
      </div>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-ink-950/95 via-ink-950/40 to-transparent" />

      <div className="pointer-events-none absolute left-10 top-[22%] z-10 max-w-[560px]">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, delay: 0.2 }}>
          <div className="label text-iri-300">Constellation intelligence · built with React + Cortex Code</div>
          <h2 className="mt-3 text-[54px] font-semibold leading-[1.02] tracking-tight text-white">
            One network.
            <br />
            <span className="bg-gradient-to-r from-iri-300 via-iri-400 to-violet bg-clip-text text-transparent">Every inch of the planet.</span>
          </h2>
          <p className="mt-4 max-w-[480px] text-[15px] leading-relaxed text-slate-300">
            Real satellites from public orbital elements, real aircraft, ships, towers and hazards from the Snowflake Marketplace — and every element on screen is something you can hover and click.
          </p>
        </motion.div>
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.8 }} className="mt-7 grid max-w-[520px] grid-cols-4 gap-3">
          {[
            { v: 66, s: '', l: 'active satellites' },
            { v: planes, s: '/6', l: 'polar planes online' },
            { v: 780, s: ' km', l: 'altitude' },
            { v: 100, s: '%', l: 'of Earth covered' },
          ].map((k) => (
            <div key={k.l} className="glass rounded-xl px-3 py-2.5">
              <div className="mono text-[22px] font-semibold text-white text-glow">
                <Ticker value={k.v} />
                {k.s}
              </div>
              <div className="text-[10.5px] text-slate-400">{k.l}</div>
            </div>
          ))}
        </motion.div>
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.2 }} className="pointer-events-auto mt-7 flex gap-3">
          <button onClick={() => setTab('constellation')} className="group flex items-center gap-2 rounded-xl bg-gradient-to-r from-iri-500 to-iri-600 px-5 py-3 text-[14px] font-semibold text-white shadow-[0_10px_40px_-10px_#1fa2ff] transition hover:brightness-110">
            Enter mission control <ArrowRight size={16} className="transition group-hover:translate-x-1" />
          </button>
          <button onClick={() => setTab('sources')} className="glass flex items-center gap-2 rounded-xl px-5 py-3 text-[14px] font-medium text-snow transition hover:border-snow/50">
            <Snowflake size={15} /> The data behind it
          </button>
        </motion.div>
      </div>

      <div className="absolute bottom-6 right-6 z-10 grid w-[min(760px,52%)] grid-cols-2 gap-2.5 xl:grid-cols-3">
        {cards.map((t, i) => {
          const Icon = t.icon;
          const mkt = t.sources.some((s) => SOURCES[s]?.kind === 'marketplace');
          const real = t.sources.some((s) => SOURCES[s]?.kind === 'real' || SOURCES[s]?.kind === 'public');
          const sim = t.sources.includes('sim');
          return (
            <motion.button
              key={t.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 1.3 + i * 0.06 }}
              onClick={() => setTab(t.id)}
              className="glass group relative overflow-hidden rounded-xl p-3 text-left transition hover:-translate-y-0.5 hover:border-iri-400/40"
            >
              <div className="absolute -right-8 -top-8 h-20 w-20 rounded-full bg-iri-500/0 blur-2xl transition group-hover:bg-iri-500/40" />
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-iri-500/15 text-iri-300">
                  <Icon size={15} />
                </div>
                <div className="flex-1 text-[13px] font-semibold text-white">{t.title}</div>
              </div>
              <div className="mt-1.5 line-clamp-2 text-[11.5px] leading-snug text-slate-400">{t.wow}</div>
              <div className="mt-2 flex gap-1">
                {mkt && (
                  <span className="flex items-center gap-1 rounded bg-snow/15 px-1.5 py-[1px] text-[9px] font-bold tracking-wider text-snow">
                    <Snowflake size={9} /> MARKETPLACE
                  </span>
                )}
                {real && (
                  <span className="flex items-center gap-1 rounded bg-ok/12 px-1.5 py-[1px] text-[9px] font-bold tracking-wider text-ok">
                    <Orbit size={9} /> REAL
                  </span>
                )}
                {sim && (
                  <span className="flex items-center gap-1 rounded bg-violet/12 px-1.5 py-[1px] text-[9px] font-bold tracking-wider text-violet">
                    <FlaskConical size={9} /> SIM
                  </span>
                )}
              </div>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}
