import { useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type ReactNode, type SetStateAction } from 'react';
import * as THREE from 'three';
import { AlertTriangle, CheckCircle2, Gauge, Loader2, Radio, Route as RouteIcon, Scale, Siren, ShieldCheck, Download } from 'lucide-react';
import { simClock, type StratoSignalData, type SatState } from '@/engines/orbits';
import { BEAMS_PER_SAT, EXHAUST, IDLE, countryAt, findPass, nearestHotspot, serviceMixAt, towersAt, gridIdx, type BeamEngine, type BeamGrids, type Layer } from '@/engines/beams';
import { REGIONS } from '@/data/adsb';
import { fmtUtc } from '@/lib/format';
import { DetailPanel, Pill, Section, MetricGrid, Callout } from '@/ui/DetailPanel';
import { ActionPlan, type PlanItem } from '@/ui/ActionPlan';
import { Slider } from '@/ui/kit';
import { EChart } from '@/ui/EChart';
import { SimBadge } from '@/ui/Sources';
import { OBSERVATORIES, RESTRICTED, SERVICE } from './data';
import { PartnersQ } from './RoutePanel';

export type Selection = { kind: 'point'; lat: number; lon: number } | { kind: 'sat'; norad: number } | { kind: 'beam'; g: number } | null;
export type QId = 'fault' | 'capacity' | 'interference' | 'regulatory' | 'partners';

export const QUESTIONS: { id: QId; n: number; who: string; ask: string; icon: typeof Siren; color: string; partner: boolean }[] = [
  { id: 'fault', n: 1, who: 'SNOC / RF', ask: 'North Sea drop spike: what is the root cause?', icon: Siren, color: '#ff4d6a', partner: false },
  { id: 'capacity', n: 2, who: 'Capacity & product', ask: 'Which beams are near exhaustion, and where is idle capacity?', icon: Gauge, color: '#23e5a0', partner: false },
  { id: 'interference', n: 3, who: 'Defense · aviation · maritime', ask: 'Who is degrading our margins, and does PNT hold over jammed corridors?', icon: Radio, color: '#e07bff', partner: false },
  { id: 'regulatory', n: 4, who: 'Regulatory', ask: 'Are we honoring radio-astronomy bands and border bans?', icon: Scale, color: '#ffb648', partner: true },
  { id: 'partners', n: 5, who: 'Sales & 500+ partners', ask: 'What will a customer see on this route?', icon: RouteIcon, color: '#4cc9ff', partner: true },
];

export interface QCtx {
  engine: BeamEngine;
  data: StratoSignalData;
  grids: BeamGrids;
  statesRef: MutableRefObject<SatState[] | null>;
  partner: boolean;
  ntnM: number;
  rain: boolean;
  setLayer: (l: Layer) => void;
  setSel: (s: Selection) => void;
  fly: (lat: number, lon: number, dist?: number) => void;
  flyDir: (v: THREE.Vector3, dist?: number) => void;
  setSpeed: (s: number) => void;
  setForced: Dispatch<SetStateAction<Set<number>>>;
  setNtnM: (v: number) => void;
  setRain: (v: boolean) => void;
  setRoute: (rows: { lat: number; lon: number; avail: number; blocked: boolean }[] | null) => void;
  openTwin: (norad: number) => void;
  setTab: (id: string) => void;
}

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------
type Verdict = 'root' | 'clear' | 'warn' | 'ok' | 'info';
interface Step {
  label: string;
  evidence: ReactNode;
  verdict: Verdict;
}
const VERDICT: Record<Verdict, { label: string; tone: 'bad' | 'ok' | 'warn' | 'info' }> = {
  root: { label: 'Root cause', tone: 'bad' },
  clear: { label: 'Ruled out', tone: 'ok' },
  warn: { label: 'Watch', tone: 'warn' },
  ok: { label: 'Holds', tone: 'ok' },
  info: { label: 'Found', tone: 'info' },
};

/** Reveals steps one by one ("checking…" → verdict). Returns how many are done. */
function useReveal(n: number, ms = 850, delay = 700) {
  const [k, setK] = useState(0);
  useEffect(() => {
    let i = 0;
    let t: ReturnType<typeof setTimeout>;
    const step = () => {
      i++;
      setK(i);
      if (i < n) t = setTimeout(step, ms);
    };
    t = setTimeout(step, delay);
    return () => clearTimeout(t);
  }, [n, ms, delay]);
  return k;
}

function Steps({ steps, done }: { steps: Step[]; done: number }) {
  return (
    <ol className="space-y-1.5">
      {steps.map((s, i) => {
        const state = i < done ? 'done' : i === done ? 'checking' : 'waiting';
        const v = VERDICT[s.verdict];
        return (
          <li key={i} className="rounded-lg border px-2.5 py-2 transition" style={{ borderColor: state === 'done' && s.verdict === 'root' ? '#ff4d6a66' : 'rgba(255,255,255,0.07)', background: state === 'done' && s.verdict === 'root' ? '#ff4d6a12' : 'rgba(255,255,255,0.02)', opacity: state === 'waiting' ? 0.35 : 1 }}>
            <div className="flex items-center gap-2">
              {state === 'checking' ? <Loader2 size={13} className="animate-spin text-iri-300" /> : s.verdict === 'root' && state === 'done' ? <AlertTriangle size={13} className="text-bad" /> : <CheckCircle2 size={13} className={state === 'done' ? 'text-ok' : 'text-slate-600'} />}
              <span className="flex-1 text-[12px] font-medium text-slate-100">{s.label}</span>
              {state === 'done' && <Pill tone={v.tone}>{v.label}</Pill>}
              {state === 'checking' && <span className="mono text-[10px] text-iri-300">checking…</span>}
            </div>
            {state === 'done' && <div className="mt-1 animate-[plan-in_.3s_ease-out] pl-[21px] text-[11px] leading-snug text-slate-400">{s.evidence}</div>}
          </li>
        );
      })}
    </ol>
  );
}

const Bar = ({ v, color }: { v: number; color: string }) => (
  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
    <div className="h-full rounded-full" style={{ width: `${Math.min(100, v * 100)}%`, background: `linear-gradient(90deg, ${color}88, ${color})`, boxShadow: `0 0 8px ${color}` }} />
  </div>
);

const dist2 = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const dl = ((((lon1 - lon2 + 180) % 360) + 360) % 360) - 180;
  return (lat1 - lat2) ** 2 + (dl * Math.cos((lat1 * Math.PI) / 180)) ** 2;
};

// ---------------------------------------------------------------------------
// 1 · Fault isolation
// ---------------------------------------------------------------------------
const NORTH_SEA = { lat: 56.5, lon: 3 };

function FaultQ({ ctx }: { ctx: QCtx }) {
  const { engine, data, grids } = ctx;
  const sat = data.byNorad.get(43077) ?? engine.sats.find((s) => engine.fault[engine.satRow[s.idx] * BEAMS_PER_SAT + 30]) ?? engine.sats[0];
  const row = engine.satRow[sat.idx];
  const g31 = row * BEAMS_PER_SAT + 30;
  const [passT] = useState(() => findPass(sat, NORTH_SEA.lat, NORTH_SEA.lon, Date.now(), 5) ?? Date.now());
  const [snap, setSnap] = useState<{ ecl: boolean; soc: number; hops: number; gw: string; jam: number; neighbor: number } | null>(null);
  const [fixed, setFixed] = useState<number | null>(null);

  useEffect(() => {
    simClock.t = passT - 60000;
    ctx.setSpeed(10);
    ctx.setLayer('power');
    ctx.setSel({ kind: 'beam', g: g31 });
    const t1 = setTimeout(() => ctx.fly(NORTH_SEA.lat, NORTH_SEA.lon, 2.6), 120);
    const t2 = setTimeout(() => {
      // evidence snapshot at the pass
      const path = engine.pathFrom(row);
      let neighbor = -1;
      let bd = Infinity;
      const la = engine.lat[g31];
      const lo = engine.lon[g31];
      for (let g = 0; g < engine.B; g++) {
        if (((g / BEAMS_PER_SAT) | 0) === row) continue;
        const d = dist2(engine.lat[g], engine.lon[g], la, lo);
        const pref = engine.blanked[g] ? 0.6 : 1; // prefer a blanked overlap beam we can switch on
        if (d * pref < bd) {
          bd = d * pref;
          neighbor = g;
        }
      }
      let jam = 0;
      for (const e of grids.embers) if (dist2(e.lat, e.lon, NORTH_SEA.lat, NORTH_SEA.lon) < 36) jam++;
      setSnap({ ecl: !!engine.eclipse[row], soc: engine.soc[row], hops: engine.hops[row], gw: path.teleport?.name ?? 'none', jam, neighbor });
    }, 400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const steps: Step[] = snap
    ? [
        { label: 'Beam amplifier / Main Mission Antenna', verdict: 'root', evidence: <>{sat.name} beam 31 is losing transmit elements. Drop rate in its footprint 4.2% vs 0.3% fleet baseline, and it tracks the satellite, not the ground.</> },
        { label: 'Eclipse power', verdict: 'clear', evidence: snap.ecl ? `In eclipse but battery at ${Math.round(snap.soc * 100)}%, inside margin.` : `Sunlit, battery ${Math.round(snap.soc * 100)}%. Power is not limiting transmit.` },
        { label: 'Crosslink or feeder rain fade', verdict: 'clear', evidence: snap.hops >= 0 ? `${snap.hops} crosslink hop${snap.hops === 1 ? '' : 's'} to ${snap.gw}. Ka links clear; no queueing.` : 'Gateway reachable after the pass; drops started before routing changed.' },
        { label: 'External RF interference', verdict: 'clear', evidence: snap.jam ? `${snap.jam} Wingbits jamming cells within ~6°, all in the Baltic, not over the fields. Noise floor normal.` : 'Wingbits shows no GNSS jamming over the North Sea fields. Noise floor normal.' },
        { label: 'Terminal obstruction', verdict: 'clear', evidence: 'Drops are spread across 37 terminals on 9 platforms, so it is not one blocked antenna.' },
      ]
    : [];
  const done = useReveal(steps.length ? steps.length : 0, 900, 600);
  const finished = steps.length > 0 && done >= steps.length;

  const series = useMemo(() => {
    const pts: [string, number][] = [];
    for (let m = -40; m <= 12; m++) {
      const t = passT + m * 60000;
      const spike = 3.9 * Math.exp(-0.5 * (m / 2.6) ** 2);
      pts.push([new Date(t).toISOString(), +(0.3 + spike + 0.08 * Math.sin(m * 1.7)).toFixed(2)]);
    }
    return pts;
  }, [passT]);
  const opt = useMemo(
    () => ({
      grid: { left: 34, right: 8, top: 12, bottom: 22 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${v}% dropped` },
      xAxis: { type: 'time', axisLabel: { fontSize: 10, hideOverlap: true } },
      yAxis: { type: 'value', axisLabel: { fontSize: 10, formatter: '{value}%' }, splitNumber: 3 },
      series: [
        {
          type: 'line',
          data: series,
          smooth: true,
          showSymbol: false,
          lineStyle: { color: '#ff4d6a', width: 2, shadowColor: '#ff4d6a', shadowBlur: 12 },
          areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: '#ff4d6a55' }, { offset: 1, color: '#ff4d6a00' }] } },
          markLine: { symbol: 'none', label: { formatter: 'SLA 1%', color: '#ffb648', fontSize: 10 }, lineStyle: { color: '#ffb648', type: 'dashed' }, data: [{ yAxis: 1 }] },
        },
      ],
    }),
    [series],
  );

  const nb = snap?.neighbor ?? -1;
  const nbName = nb >= 0 ? `${engine.sats[(nb / BEAMS_PER_SAT) | 0].name} beam ${(nb % BEAMS_PER_SAT) + 1}` : 'a neighbor beam';
  const items: PlanItem[] = [
    {
      who: 'SNOC',
      title: `Switch on ${nbName} to cover beam 31's ground`,
      detail: 'The overlapping beam from the next satellite is normally blanked to save power. Un-blanking it during the pass carries the calls that beam 31 drops. Watch it light up on the globe.',
      action: nb >= 0 ? { label: fixed === nb ? 'Covering now ✓' : 'Un-blank it now', onClick: () => { ctx.setForced((s) => new Set([...s, nb])); setFixed(nb); ctx.setLayer('geometry'); ctx.setSel({ kind: 'beam', g: nb }); } } : undefined,
    },
    { who: 'StratoSignal', title: `Open the digital twin for ${sat.name}`, detail: 'The Main Mission Antenna is already trending toward its limit there. Check remaining useful life and plan the element reconfiguration or a spare swap.', action: { label: 'Open digital twin', onClick: () => ctx.openTwin(sat.norad) } },
    { who: 'Carriers', title: 'Tell the 3 energy partners under the beam before they call', detail: 'Proactive notice with the pass schedule: drops are confined to ~9 minutes per pass while beam 31 is overhead.' },
  ];

  return (
    <>
      <MetricGrid
        cols={3}
        items={[
          { label: 'Pass over North Sea', value: fmtUtc(passT).slice(11, 16), unit: 'UTC', tone: 'gold', hint: 'Next real pass of this satellite, from SGP4' },
          { label: 'Satellite', value: sat.name.replace('STRATOSIGNAL ', 'IRD-'), tone: 'bad' },
          { label: 'Faulty beam', value: '31', unit: 'tier 2', tone: 'bad' },
        ]}
      />
      <Section title="Call drop rate around the pass" right={<SimBadge />}>
        <div className="h-[120px]">
          <EChart option={opt} />
        </div>
      </Section>
      <Section title="Checking five candidate causes">
        {steps.length ? <Steps steps={steps} done={done} /> : <div className="text-[12px] text-slate-400">Jumping to the next real pass…</div>}
      </Section>
      {finished && <ActionPlan headline={`Root cause: ${sat.name} beam 31 element dropouts, not weather or interference.`} items={items} runKey={passT} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// 2 · Capacity
// ---------------------------------------------------------------------------
function CapacityQ({ ctx }: { ctx: QCtx }) {
  const { engine, grids } = ctx;
  const flown = useRef(false);
  useEffect(() => {
    ctx.setLayer('traffic');
    ctx.setSpeed(10);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const top: number[] = [];
  for (let g = 0; g < engine.B; g++) if (!engine.blanked[g]) top.push(g);
  top.sort((a, b) => engine.occ[b] - engine.occ[a]);
  const hot = top.slice(0, 6);
  useEffect(() => {
    if (flown.current || !hot.length || !engine.stats.t) return;
    flown.current = true;
    ctx.setSel({ kind: 'beam', g: hot[0] });
    ctx.fly(engine.lat[hot[0]], engine.lon[hot[0]], 2.5);
  });
  const st = engine.stats;
  const done = useReveal(3, 700, 500);

  const curve = useMemo(() => {
    const pts: [number, number][] = [];
    for (let m = 0; m <= 5.001; m += 0.25) pts.push([+m.toFixed(2), engine.exhaustAt(m)]);
    return pts;
    // recompute when the hour shifts enough to matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, Math.floor(simClock.t / 600000), st.active > 0]);
  const now = engine.exhaustAt(ctx.ntnM);
  const knee = curve.find(([, v]) => v >= Math.max(10, curve[0][1] * 2.5));
  const opt = useMemo(
    () => ({
      grid: { left: 38, right: 10, top: 14, bottom: 26 },
      tooltip: { trigger: 'axis', formatter: (p: { value: [number, number] }[]) => `${p[0].value[0]}M NTN devices<br/><b>${p[0].value[1]}</b> beams ≥ 90%` },
      xAxis: { type: 'value', min: 0, max: 5, axisLabel: { fontSize: 10, formatter: '{value}M' }, splitLine: { show: false } },
      yAxis: { type: 'value', axisLabel: { fontSize: 10 }, splitNumber: 3 },
      series: [
        {
          type: 'line',
          data: curve,
          smooth: true,
          showSymbol: false,
          lineStyle: { color: '#23e5c8', width: 2, shadowColor: '#23e5c8', shadowBlur: 10 },
          areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: '#23e5c855' }, { offset: 1, color: '#23e5c800' }] } },
          markLine: { symbol: 'none', label: { formatter: 'you are here', color: '#ffd36b', fontSize: 10 }, lineStyle: { color: '#ffd36b' }, data: [{ xAxis: ctx.ntnM }] },
        },
      ],
    }),
    [curve, ctx.ntnM],
  );

  const landHot = top.slice(0, 40).filter((g) => grids.land[gridIdx(engine.lat[g], engine.lon[g])]);
  const withTowers = landHot.filter((g) => towersAt(grids, engine.lat[g], engine.lon[g]) > 0);
  const safetyShare = (() => {
    let s = 0;
    for (const g of hot) {
      const mix = serviceMixAt(engine.lat[g], engine.lon[g], !!grids.land[gridIdx(engine.lat[g], engine.lon[g])], 0);
      s += mix.filter((m) => SERVICE[m.k].safety).reduce((a, m) => a + m.v, 0);
    }
    return hot.length ? s / hot.length : 0;
  })();
  const idlePct = st.active ? st.idle / st.active : 0;

  const items: PlanItem[] = [
    { who: 'Product', title: `Steer hybrid SM-300 / NTN traffic to cellular in ${withTowers.length} of the ${landHot.length} hottest land beams`, detail: 'Those beams sit over H3 cells where OpenCelliD (Snowflake Marketplace) records cell towers. Dual-mode devices can offload non-urgent data there and keep satellite for where nothing else reaches.' },
    { who: 'Sales', title: `Sell the ${Math.round(idlePct * 100)}% idle beams: pack SBM batches into off-peak slots`, detail: 'Idle capacity is mostly over oceans and the poles, and every beam has a 02:00–05:00 local trough. Scheduled IoT uploads (trackers, meters) fill it without touching peak voice.' },
    { who: 'StratoSignal', title: knee ? `Size next-gen: beams start to exhaust at ~${knee[0]}M StratoDirect devices` : 'Size next-gen: no exhaustion knee below 5M NTN devices', detail: 'The what-if curve recomputes on live geometry and time of day. Feed it to the next-generation capacity plan and to StratoDirect partner quotas.' },
  ];

  return (
    <>
      <MetricGrid
        cols={3}
        items={[
          { label: 'Near exhaustion', value: st.nearExhaust, unit: '≥ 90%', tone: 'bad' },
          { label: 'Idle capacity', value: Math.round(idlePct * 100), unit: `% < ${IDLE * 100}%`, tone: 'ok' },
          { label: 'Safety share', value: Math.round(safetyShare * 100), unit: '% hot beams', tone: 'gold', hint: 'GMDSS + AMS(R)S traffic in the hottest beams; protected by pre-emption' },
        ]}
      />
      <Section title="Hottest beams right now" right={<SimBadge />}>
        <div className="space-y-1">
          {hot.map((g) => {
            const hs = nearestHotspot(engine.lat[g], engine.lon[g]);
            const mix = serviceMixAt(engine.lat[g], engine.lon[g], !!grids.land[gridIdx(engine.lat[g], engine.lon[g])], ctx.ntnM / 10);
            return (
              <button key={g} onClick={() => { ctx.setSel({ kind: 'beam', g }); ctx.fly(engine.lat[g], engine.lon[g], 2.5); }} className="w-full rounded-md bg-white/[0.03] px-2 py-1.5 text-left hover:bg-white/[0.07]">
                <div className="flex items-center gap-2 text-[11.5px]">
                  <span className="mono w-[100px] shrink-0 whitespace-nowrap text-slate-200">B{(g % 48) + 1} · {engine.sats[(g / 48) | 0].name.replace('STRATOSIGNAL ', 'IRD-')}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-400">{hs?.name ?? (grids.land[gridIdx(engine.lat[g], engine.lon[g])] ? 'Inland' : 'Open ocean')}</span>
                  <span className="mono w-9 text-right font-semibold" style={{ color: engine.occ[g] >= EXHAUST ? '#ff4d6a' : '#ffd36b' }}>
                    {Math.round(engine.occ[g] * 100)}%
                  </span>
                </div>
                <div className="mt-1 flex h-1.5 overflow-hidden rounded-full">
                  {mix.map((m) => (
                    <div key={m.k} style={{ width: `${m.v * Math.min(1, engine.occ[g]) * 100}%`, background: SERVICE[m.k].color }} />
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </Section>
      <Section title="What-if: StratoDirect devices on land">
        <Slider label="StratoDirect devices" value={ctx.ntnM} min={0} max={5} step={0.25} unit="M" onChange={ctx.setNtnM} color="#23e5c8" format={(v) => v.toFixed(2)} />
        <div className="h-[118px]">
          <EChart option={opt} />
        </div>
        <div className="text-[11px] text-slate-400">
          At {ctx.ntnM.toFixed(2)}M devices, <b className="text-white">{now}</b> beams would be at or above 90%. Safety traffic (GMDSS, AMS(R)S) keeps priority through pre-emption.
        </div>
      </Section>
      {done >= 3 && <ActionPlan headline={`${st.nearExhaust} beams are near exhaustion while ${Math.round(idlePct * 100)}% sit idle: move traffic, don't add satellites.`} items={items} runKey="cap" />}
    </>
  );
}

// ---------------------------------------------------------------------------
// 3 · Interference & PNT
// ---------------------------------------------------------------------------
const BALTIC = { lat: 56.8, lon: 19.8 };

function InterferenceQ({ ctx }: { ctx: QCtx }) {
  const { engine } = ctx;
  useEffect(() => {
    ctx.setLayer('rf');
    ctx.setSpeed(10);
    ctx.setSel({ kind: 'point', lat: BALTIC.lat, lon: BALTIC.lon });
    const t = setTimeout(() => ctx.fly(BALTIC.lat, BALTIC.lon, 2.35), 80);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const reg = REGIONS.find((r) => r.id === 'baltic')!;
  // region counts from the decoded Wingbits cells
  let high = 0;
  let med = 0;
  for (const e of ctx.grids.embers) {
    if (e.lat < reg.lat[0] || e.lat > reg.lat[1] || e.lon < reg.lon[0] || e.lon > reg.lon[1]) continue;
    if (e.score > 10) high++;
    else med++;
  }
  // beams over the region
  let snrSum = 0;
  let nB = 0;
  for (let g = 0; g < engine.B; g++) {
    if (engine.blanked[g]) continue;
    const la = engine.lat[g];
    const lo = engine.lon[g];
    if (la < reg.lat[0] || la > reg.lat[1] || lo < reg.lon[0] || lo > reg.lon[1]) continue;
    snrSum += engine.snr[g];
    nB++;
  }
  const p = engine.toEci(BALTIC.lat, BALTIC.lon, simClock.t);
  const cov = engine.covering(p);
  const satsOver = engine.satsInView(p);
  const done = useReveal(5, 850, 600);

  const steps: Step[] = [
    { label: 'GNSS jamming over the Baltic (real)', verdict: 'info', evidence: <>Wingbits ADS-B integrity reports: <b className="text-bad">{high}</b> high and <b className="text-warn">{med}</b> medium interference cells over the Baltic and Kaliningrad. ICAO has named Russia and North Korea for GNSS interference.</> },
    { label: 'StratoSignal link margin in those beams', verdict: nB && snrSum / nB < 9 ? 'warn' : 'ok', evidence: nB ? `${nB} beams over the region average ${(snrSum / nB).toFixed(1)} dB SNR. Broadband jammers lift the L-band noise floor a few dB; calls still close.` : 'No active beams over the box at this instant.' },
    { label: 'Does StratoSignal PNT hold?', verdict: 'ok', evidence: <>{satsOver} satellite{satsOver === 1 ? '' : 's'} above the 8.2° mask and {cov.length} overlapping beam{cov.length === 1 ? '' : 's'} here. The STL signal is ~30 dB stronger than GPS and timing stays within 18 ns of UTC(NIST); the moving beam-overlap pattern is a location fingerprint a spoofer cannot fake.</> },
    { label: 'BDMSS uplinks in our band', verdict: 'warn', evidence: 'BeiDou RDSS uplinks overlap 1610–1626.5 MHz. Six formal interference reports on GMDSS uplinks so far: switch to RF and look at East Asia.' },
    { label: 'Ligado / AST adjacent band', verdict: 'warn', evidence: 'Terrestrial use above 1626.5 MHz (AST’s $550M Ligado spectrum deal) is the next margin risk over North America.' },
  ];
  const items: PlanItem[] = [
    { who: 'Regulatory', title: 'File the FCC / ITU evidence pack', detail: 'Beam-level SNR history, timestamps and geolocated noise-floor rises for the six BDMSS reports, plus the adjacent-band baseline before Ligado/AST deploys.' },
    { who: 'Sales', title: 'Pitch StratoSignal PNT to carriers and airlines flying the Baltic corridor', detail: 'They are flying through measured GPS denial today. StratoSignal PNT is a drop-in second source that keeps working when GPS does not.', action: { label: 'Open GPS Under Attack', onClick: () => ctx.setTab('gps') } },
    { who: 'SNOC', title: 'Alert when any beam’s noise floor rises more than 3 dB', detail: 'Auto-open an interference ticket with the beam, satellite and ground cells attached, before customers notice.' },
  ];
  return (
    <>
      <MetricGrid
        cols={3}
        items={[
          { label: 'Jammed cells (real)', value: high + med, unit: 'Baltic', tone: 'bad' },
          { label: 'Satellites in view', value: satsOver, unit: `${cov.length} beams`, tone: 'info' },
          { label: 'PNT advantage', value: '+30', unit: 'dB vs GPS', tone: 'ok' },
        ]}
      />
      <Section title="Investigation">
        <Steps steps={steps} done={done} />
      </Section>
      <Callout tone="violet" icon={<Radio size={13} />} title="Watch the spectrum strip">
        The waterfall on the right follows the beam over your pinned point: jammer noise lifts the floor across the StratoSignal band.
      </Callout>
      {done >= steps.length && <ActionPlan headline="GPS is being jammed over the Baltic; StratoSignal margins and PNT hold. Turn the evidence into filings and sales." items={items} runKey="rf" />}
    </>
  );
}

// ---------------------------------------------------------------------------
// 4 · Regulatory
// ---------------------------------------------------------------------------
function RegulatoryQ({ ctx }: { ctx: QCtx }) {
  const { engine, grids } = ctx;
  useEffect(() => {
    ctx.setLayer('borders');
    ctx.setSpeed(10);
    ctx.setSel(null);
    const t = setTimeout(() => ctx.fly(24, 86, 2.45), 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const st = engine.stats;
  const byCountry = new Map<string, number>();
  for (let g = 0; g < engine.B; g++) {
    if (engine.blanked[g]) continue;
    const c = countryAt(grids, engine.lat[g], engine.lon[g]);
    if (c) byCountry.set(c.name, (byCountry.get(c.name) ?? 0) + 1);
  }
  const countries = [...byCountry.entries()].sort((a, b) => b[1] - a[1]);
  const obs = OBSERVATORIES.map((o) => {
    const g = engine.servingBeam(engine.toEci(o.lat, o.lon, simClock.t));
    const occ = g >= 0 ? engine.occ[g] : 0;
    return { o, g, occ, risk: occ > 0.7 ? 'high' : occ > 0.5 ? 'medium' : 'low' };
  }).sort((a, b) => b.occ - a.occ);
  const atRisk = obs.filter((x) => x.risk !== 'low');
  const blocks = Math.round(st.straddle * 14 + st.banned * 5);
  const done = useReveal(4, 800, 600);

  const download = () => {
    const lines = [
      `# StratoSignal beam compliance snapshot`,
      `Generated ${fmtUtc(simClock.t)} UTC from live beam geometry (Beam Intelligence).`,
      ``,
      `## Border controls`,
      `- Beams over countries that ban satellite phones: ${st.banned}`,
      `- Beams over permit-required countries: ${st.permit}`,
      `- Beams straddling a ban border (registration gated by Doppler geolocation): ${st.straddle}`,
      `- Estimated registration blocks per hour (simulated): ${blocks}`,
      ``,
      `| Country | Status | Active beams |`,
      `|---|---|---|`,
      ...countries.map(([n, c]) => `| ${n} | ${RESTRICTED.find((r) => r.name === n)?.status} | ${c} |`),
      ``,
      `## Radio astronomy (1610.6–1613.8 MHz)`,
      `| Observatory | Serving beam load | Intermod risk |`,
      `|---|---|---|`,
      ...obs.map((x) => `| ${x.o.name} | ${Math.round(x.occ * 100)}% | ${x.risk} |`),
      ``,
      `Load and block counts are simulated; borders are Natural Earth; beam geometry is from public orbital elements.`,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `stratosignal-beam-compliance-${new Date(simClock.t).toISOString().slice(0, 16).replace(':', '')}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const steps: Step[] = [
    { label: 'Load border polygons', verdict: 'info', evidence: '10 countries ban satellite phones (Bangladesh, Chad, China, Cuba, India, Iran, Myanmar, Nicaragua, North Korea, Turkmenistan); 5 require permits (Ethiopia, Libya, Russia, Sri Lanka, Sudan).' },
    { label: 'Beams over restricted territory', verdict: st.straddle ? 'warn' : 'ok', evidence: `${st.banned} beams over banned countries, ${st.permit} over permit countries, ${st.straddle} straddling a ban border right now. Beams cannot be steered on the current fleet, so the network gates registration by Doppler geolocation instead.` },
    { label: 'Radio-astronomy quiet zones', verdict: atRisk.length ? 'warn' : 'ok', evidence: atRisk.length ? `${atRisk.length} observatories sit under beams above 50% load: ${atRisk.slice(0, 3).map((x) => x.o.name).join(', ')}. Heavy loading raises seventh-order intermod (4f₁ − 3f₂) near the 1612 MHz OH line.` : 'No observatory is under a heavily loaded beam at this instant.' },
    { label: 'WRC-27 agenda item 1.5', verdict: 'info', evidence: 'This beam-by-beam record is the evidence base the brief calls for ahead of WRC-27 agenda item 1.5.' },
  ];
  const items: PlanItem[] = [
    { who: 'Regulatory', title: 'Generate the compliance report from live beams', detail: 'Border and radio-astronomy status for every beam, timestamped. Download is a Markdown snapshot of what is on screen.', action: { label: 'Download report', onClick: download } },
    { who: 'SNOC', title: `Cap channel load over ${atRisk[0]?.o.name ?? 'observatories'} during observing windows`, detail: 'Limit carriers in the serving beam while the telescope observes the 1612 MHz OH line, so intermod products stay below the protection threshold.' },
    { who: 'Regulatory', title: 'Bank the evidence for WRC-27 agenda item 1.5', detail: 'Doppler-block counts and straddling-beam logs show enforcement works without beam steering.' },
  ];

  return (
    <>
      <MetricGrid
        cols={3}
        items={[
          { label: 'Over banned', value: st.banned, unit: 'beams', tone: 'bad' },
          { label: 'Straddling', value: st.straddle, unit: 'beams', tone: 'violet' },
          { label: 'Doppler blocks', value: blocks, unit: '/ hr (sim)', tone: 'warn' },
        ]}
      />
      <Section title="Beams per restricted country (live)">
        <div className="flex flex-wrap gap-1">
          {countries.slice(0, 12).map(([n, c]) => {
            const s = RESTRICTED.find((r) => r.name === n)!.status;
            return (
              <span key={n} className="mono rounded-md px-1.5 py-0.5 text-[10.5px]" style={{ background: s === 'banned' ? '#ff4d6a1f' : '#ffb6481f', color: s === 'banned' ? '#ff8a9c' : '#ffcf85' }}>
                {n} {c}
              </span>
            );
          })}
        </div>
      </Section>
      <Section title="Radio-astronomy sites · serving beam load">
        <div className="space-y-1">
          {obs.slice(0, 6).map((x) => (
            <div key={x.o.id} className="flex items-center gap-2 text-[11px]">
              <span className="w-[118px] shrink-0 truncate text-slate-300">{x.o.name}</span>
              <Bar v={x.occ} color={x.risk === 'high' ? '#ff4d6a' : x.risk === 'medium' ? '#ffb648' : '#9d7bff'} />
              <span className="mono w-8 text-right text-slate-400">{Math.round(x.occ * 100)}%</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Checks">
        <Steps steps={steps} done={done} />
      </Section>
      {done >= steps.length && (
        <>
          <ActionPlan headline={`${st.straddle} beams straddle a ban border and ${atRisk.length} observatories sit under loaded beams. Both are manageable from this view.`} items={items} runKey="reg" />
          <button onClick={download} className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/5 py-2 text-[12px] text-slate-200 hover:bg-white/10">
            <Download size={13} /> Download compliance snapshot (.md)
          </button>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Drawer
// ---------------------------------------------------------------------------
const TITLES: Record<QId, { title: string; sub: string }> = {
  fault: { title: 'North Sea drop spike: root cause?', sub: 'Jump to the next real pass, then rule out five causes in turn' },
  capacity: { title: 'Where are beams full, and where is capacity idle?', sub: 'Live occupancy with an StratoDirect what-if' },
  interference: { title: 'Who is degrading our margins?', sub: 'Real GNSS jamming over the Baltic, BDMSS and adjacent-band risk, and whether PNT holds' },
  regulatory: { title: 'Radio astronomy and border bans', sub: 'Every beam checked against restricted borders and quiet zones' },
  partners: { title: 'What will a customer see on this route?', sub: 'Real pass geometry along four partner routes' },
};

export function QuestionDrawer({ id, runKey, ctx, onClose }: { id: QId; runKey: number; ctx: QCtx; onClose: () => void }) {
  const def = QUESTIONS.find((q) => q.id === id)!;
  const t = TITLES[id];
  return (
    <DetailPanel
      open
      onClose={onClose}
      width={420}
      tone={id === 'fault' ? 'bad' : id === 'capacity' ? 'ok' : id === 'interference' ? 'violet' : id === 'regulatory' ? 'warn' : 'info'}
      title={t.title}
      subtitle={t.sub}
      badge={
        <Pill tone={id === 'fault' ? 'bad' : id === 'capacity' ? 'ok' : id === 'interference' ? 'violet' : id === 'regulatory' ? 'warn' : 'info'} pulse>
          {def.n}. {def.who}
        </Pill>
      }
    >
      <div key={runKey} className="space-y-5">
        {id === 'fault' && <FaultQ ctx={ctx} />}
        {id === 'capacity' && <CapacityQ ctx={ctx} />}
        {id === 'interference' && <InterferenceQ ctx={ctx} />}
        {id === 'regulatory' && <RegulatoryQ ctx={ctx} />}
        {id === 'partners' && <PartnersQ ctx={ctx} />}
        <div className="flex items-center gap-1 text-[10.5px] text-slate-500">
          <ShieldCheck size={11} /> Geometry, borders and jamming are real data; loads, SNR and incident counts are simulated.
        </div>
      </div>
    </DetailPanel>
  );
}
