import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import gsap from 'gsap';
import { Pause, Play, Crosshair, Compass, Lock, Orbit, Activity, Radio, Zap, Network, Flag, Wrench, MapPin, CloudRain, TrendingUp, ShieldCheck, Satellite as SatIcon, ArrowRight, type LucideIcon } from 'lucide-react';
import { SpaceCanvas, Earth, GeoMarker } from '@/engines/globe/Globe';
import { Constellation } from '@/engines/globe/Constellation';
import { BeamField, BeamGroundOverlays, GroundRoute } from '@/engines/globe/BeamField';
import { simClock, useStratoSignal, type Link, type Sat, type SatState } from '@/engines/orbits';
import {
  BEAMS_PER_SAT,
  BEAM_LAYOUT,
  BeamEngine,
  BORDER_COLOR,
  EXHAUST,
  HOP_COLORS,
  OCC_STOPS,
  SNR_STOPS,
  TIER_COLOR,
  loadBeamGrids,
  nearestHotspot,
  countryAt,
  gridIdx,
  serviceMixAt,
  type BeamGrids,
  type Layer,
} from '@/engines/beams';
import { fmtLatLon, fmtUtc } from '@/lib/format';
import { DetailPanel, Pill, Section, MetricGrid, KV, Callout } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Toggle, Loading, Slider } from '@/ui/kit';
import { useApp } from '@/app/store';
import { BeamArray, beamHex } from './BeamArray';
import { SpectrumStrip } from './SpectrumStrip';
import { QUESTIONS, QuestionDrawer, type QCtx, type QId, type Selection } from './questions';
import { ValuePanel } from './ValuePanel';
import { OBSERVATORIES, SERVICE, SNOC, TELEPORTS } from './data';

const camApi: { fly?: (dir: THREE.Vector3, dist?: number) => void } = {};

function CameraRig() {
  const { camera, controls, size } = useThree();
  useEffect(() => {
    camApi.fly = (dir, dist = 2.6) => {
      // narrow viewports need more distance to keep the region framed between the side panels
      const aspect = size.width / Math.max(1, size.height);
      const k = (aspect < 1.6 ? Math.sqrt(1.6 / Math.max(0.6, aspect)) : 1) * 1.15;
      const t = dir.clone().normalize().multiplyScalar(dist * k);
      gsap.to(camera.position, {
        x: t.x,
        y: t.y,
        z: t.z,
        duration: 1.9,
        ease: 'power3.inOut',
        onUpdate: () => {
          camera.lookAt(0, 0, 0);
          (controls as unknown as { update?: () => void })?.update?.();
        },
      });
    };
    return () => {
      camApi.fly = undefined;
    };
  }, [camera, controls, size.width, size.height]);
  return null;
}

export const LAYERS: { id: Layer; label: string; sub: string; icon: LucideIcon; color: string; partner: boolean; basis: string }[] = [
  { id: 'geometry', label: 'Geometry', sub: 'Tiers · blanking', icon: Orbit, color: '#ffd36b', partner: true, basis: 'Real orbits (SGP4) and the overlap blanking rule' },
  { id: 'traffic', label: 'Traffic', sub: 'Load · service mix', icon: Activity, color: '#23e5a0', partner: false, basis: 'Simulated demand: hotspots × local time of day × NASA city lights' },
  { id: 'rf', label: 'RF & interference', sub: 'SNR · BDMSS · jamming', icon: Radio, color: '#e07bff', partner: false, basis: 'Real Wingbits jamming cells and observatory sites; simulated SNR' },
  { id: 'power', label: 'Power', sub: 'Eclipse · battery', icon: Zap, color: '#ffb648', partner: false, basis: 'Real Earth-shadow geometry; simulated battery and MMA faults' },
  { id: 'backhaul', label: 'Backhaul', sub: 'Crosslinks · teleports', icon: Network, color: '#4cc9ff', partner: false, basis: 'Real crosslink rules and teleport sites; simulated rain fade' },
  { id: 'borders', label: 'Borders & PNT', sub: 'Bans · jammed air', icon: Flag, color: '#ff4d6a', partner: true, basis: 'Real Natural Earth borders and Wingbits jamming; simulated Doppler blocks' },
];

const gradient = (stops: [number, string][], max: number) => `linear-gradient(90deg, ${stops.map(([v, c]) => `${c} ${(v / max) * 100}%`).join(', ')})`;

function LayerLegend({ layer }: { layer: Layer }) {
  const dot = (c: string, l: ReactNode, dashed = false) => (
    <span key={String(l)} className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full" style={dashed ? { border: `1px dashed ${c}` } : { background: c, boxShadow: `0 0 6px ${c}` }} />
      {l}
    </span>
  );
  const bar = (stops: [number, string][], lo: string, hi: string, max: number, note?: string) => (
    <span key="bar" className="inline-flex items-center gap-2">
      <span className="mono text-slate-400">{lo}</span>
      <span className="h-2 w-28 rounded-full" style={{ background: gradient(stops, max) }} />
      <span className="mono text-slate-400">{hi}</span>
      {note && <span className="text-slate-400">{note}</span>}
    </span>
  );
  let body: ReactNode;
  switch (layer) {
    case 'geometry':
      body = [dot(TIER_COLOR[1], 'Tier 1 (16/32/48)'), dot(TIER_COLOR[2], 'Tier 2'), dot(TIER_COLOR[3], 'Tier 3'), dot(TIER_COLOR[4], 'Tier 4 (outer)'), dot('#8aa0c4', 'Blanked', true)];
      break;
    case 'traffic':
      body = [bar(OCC_STOPS, '0%', '100%', 1, '· pulsing ≥ 90%'), dot('#ff4d6a', 'MMA fault')];
      break;
    case 'rf':
      body = [bar(SNR_STOPS.map(([v, c]) => [v - 3, c]), '3 dB', '14 dB SNR', 11), dot('#e07bff', 'BDMSS'), dot('#ff8a4c', 'GNSS jamming (real)')];
      break;
    case 'power':
      body = [dot('#ffd36b', 'Sunlit'), dot('#3d6bd8', 'Eclipse'), dot('#ffb648', 'Battery < 82%'), dot('#ff4d6a', 'Low battery / MMA fault')];
      break;
    case 'backhaul':
      body = [...HOP_COLORS.slice(0, 6).map((c, i) => dot(c, i === 0 ? 'Over a teleport' : i === 5 ? '5+ hops' : `${i} hop${i > 1 ? 's' : ''}`)), dot('#ff4d6a', 'No route')];
      break;
    case 'borders':
      body = [dot(BORDER_COLOR.banned, 'Sat phones banned'), dot(BORDER_COLOR.permit, 'Permit required'), dot(BORDER_COLOR.straddle, 'Straddles a ban border'), dot(BORDER_COLOR.pnt, 'PNT over jammed airspace')];
      break;
  }
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">{body}</div>;
}

interface Handover {
  at: number;
  from: number;
  to: number;
  sat: boolean;
}

export default function BeamsTab() {
  const data = useStratoSignal();
  const [grids, setGrids] = useState<BeamGrids | null>(null);
  useEffect(() => {
    let alive = true;
    loadBeamGrids().then((g) => alive && setGrids(g));
    return () => {
      alive = false;
    };
  }, []);
  const engine = useMemo(() => (data && grids ? new BeamEngine(data, grids) : null), [data, grids]);
  const statesRef = useRef<SatState[] | null>(null);
  const linksRef = useRef<Link[]>([]);
  const [layer, setLayer] = useState<Layer>('geometry');
  const [partner, setPartner] = useState(false);
  const [sel, setSel] = useState<Selection>(null);
  const [q, setQ] = useState<QId | null>(null);
  const [runKey, setRunKey] = useState(0);
  const [valueOpen, setValueOpen] = useState(false);
  const [ntnM, setNtnM] = useState(0);
  const [rain, setRain] = useState(false);
  const [forced, setForced] = useState<Set<number>>(() => new Set());
  const [route, setRoute] = useState<{ lat: number; lon: number; avail: number; blocked: boolean }[] | null>(null);
  const [showLinks, setShowLinks] = useState(true);
  const [showOrbits, setShowOrbits] = useState(false);
  const [showSites, setShowSites] = useState(true);
  const [showObs, setShowObs] = useState(true);
  const [speed, setSpeed] = useState(10);
  const [paused, setPaused] = useState(false);
  const [, setTick] = useState(0);
  const [handovers, setHandovers] = useState<Handover[]>([]);
  const pred = useRef<{ at: number; nextBeam: number | null; nextSat: number | null; nextSatName: string | null } | null>(null);
  const lastServe = useRef(-1);
  const openTwin = useApp((s) => s.openTwin);
  const setTab = useApp((s) => s.setTab);

  useEffect(() => {
    simClock.t = Date.now();
    simClock.speed = 10;
    simClock.paused = false;
  }, []);

  useEffect(() => {
    if (!engine) return;
    engine.opts = { layer, ntnM, rainSvalbard: rain, forced };
  }, [engine, layer, ntnM, rain, forced]);

  // UI refresh at 4 Hz
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(id);
  }, []);

  // serving beam + handover tracking for a pinned ground point
  const serve = engine && sel?.kind === 'point' && engine.stats.t ? engine.servingBeam(engine.toEci(sel.lat, sel.lon, simClock.t)) : -1;
  useEffect(() => {
    if (!engine || sel?.kind !== 'point') {
      lastServe.current = -1;
      return;
    }
    if (serve !== lastServe.current) {
      if (lastServe.current >= 0 && serve >= 0) {
        const from = lastServe.current;
        setHandovers((h) => [{ at: simClock.t, from, to: serve, sat: ((from / BEAMS_PER_SAT) | 0) !== ((serve / BEAMS_PER_SAT) | 0) }, ...h].slice(0, 8));
      }
      lastServe.current = serve;
      const p = engine.predictHandovers(sel.lat, sel.lon, simClock.t);
      pred.current = { at: simClock.t, nextBeam: p.nextBeam, nextSat: p.nextSat, nextSatName: p.nextSatG >= 0 ? engine.sats[(p.nextSatG / BEAMS_PER_SAT) | 0].name : null };
    }
  });
  useEffect(() => {
    setHandovers([]);
    pred.current = null;
    lastServe.current = -1;
  }, [sel?.kind === 'point' ? `${sel.lat},${sel.lon}` : null]); // eslint-disable-line react-hooks/exhaustive-deps

  // hover tooltip over beams
  const hover = useRef({ earth: 0, win: 0, shown: false, last: 0 });
  useEffect(() => {
    const onWin = () => {
      hover.current.win = performance.now();
    };
    window.addEventListener('pointermove', onWin, { passive: true });
    const id = setInterval(() => {
      const h = hover.current;
      if (h.shown && h.win - h.earth > 120) {
        h.shown = false;
        hideTip();
      }
    }, 150);
    return () => {
      window.removeEventListener('pointermove', onWin);
      clearInterval(id);
    };
  }, []);

  if (!data || !grids || !engine) return <Loading label="Lighting 3,168 spot beams" />;

  const st = engine.stats;
  const selSat = sel?.kind === 'sat' ? data.byNorad.get(sel.norad) ?? null : null;
  const selRow = selSat ? engine.satRow[selSat.idx] : -1;
  const focusBeam = sel?.kind === 'beam' ? sel.g : sel?.kind === 'point' ? (serve >= 0 ? serve : null) : null;
  const focusRow = selRow >= 0 ? selRow : focusBeam !== null ? (focusBeam / BEAMS_PER_SAT) | 0 : null;
  const layerDef = LAYERS.find((l) => l.id === layer)!;

  const pickLayer = (l: Layer) => {
    const def = LAYERS.find((x) => x.id === l)!;
    if (partner && !def.partner) return;
    setLayer(l);
  };

  const fly = (lat: number, lon: number, dist = 2.5) => camApi.fly?.(engine.toEci(lat, lon, simClock.t), dist);

  const selectSat = (s: Sat) => {
    if (engine.satRow[s.idx] < 0) return;
    setSel({ kind: 'sat', norad: s.norad });
    const p = statesRef.current?.[s.idx];
    if (p?.ok) camApi.fly?.(p.pos, 2.4);
  };

  const beamRows = (g: number): [string, string][] => {
    const i = (g / BEAMS_PER_SAT) | 0;
    const rows: [string, string][] = [];
    if (engine.blanked[g]) return [['State', 'Blanked: a neighbor covers this ground']];
    if (layer === 'traffic' && !partner) rows.push(['Occupancy', `${Math.round(engine.occ[g] * 100)}%`]);
    if (layer === 'rf' && !partner) rows.push(['SNR', `${engine.snr[g].toFixed(1)} dB`]);
    if (layer === 'power' && !partner) rows.push([engine.eclipse[i] ? 'Eclipse' : 'Sunlit', `battery ${Math.round(engine.soc[i] * 100)}%`]);
    if (layer === 'backhaul' && !partner) rows.push(['Hops to teleport', engine.hops[i] < 0 ? 'no route' : String(engine.hops[i])]);
    const c = countryAt(grids, engine.lat[g], engine.lon[g]);
    if (c) rows.push(['Country', `${c.name} · ${c.status}`]);
    return rows;
  };

  const onEarthMove = (lat: number, lon: number) => {
    const h = hover.current;
    h.earth = performance.now();
    if (h.earth - h.last < 70) return;
    h.last = h.earth;
    const g = engine.servingBeam(engine.toEci(lat, lon, simClock.t));
    if (g < 0) return;
    const L = BEAM_LAYOUT[g % BEAMS_PER_SAT];
    const s = engine.sats[(g / BEAMS_PER_SAT) | 0];
    h.shown = true;
    showTip(
      <TipBody
        title={`Beam ${L.id} · ${s.name}`}
        accent={beamHex(engine, g)}
        rows={[['Tier', `${L.tier} · panel ${L.panel + 1}`], ['Under cursor', fmtLatLon(lat, lon)], ...beamRows(g)]}
        foot="Click to pin this point and follow its handovers"
      />,
    );
  };

  const runQuestion = (id: QId) => {
    const def = QUESTIONS.find((x) => x.id === id)!;
    if (partner && !def.partner) return;
    setValueOpen(false);
    setQ(id);
    setRunKey((k) => k + 1);
  };

  const ctx: QCtx = {
    engine,
    data,
    grids,
    statesRef,
    partner,
    ntnM,
    rain,
    setLayer,
    setSel,
    fly,
    flyDir: (v, d) => camApi.fly?.(v, d),
    setSpeed: (s) => {
      simClock.speed = s;
      setSpeed(s);
    },
    setForced,
    setNtnM,
    setRain,
    setRoute,
    openTwin,
    setTab,
  };

  const now = simClock.t;
  const countdown = (v: number | null | undefined) => {
    if (v === null || v === undefined || !pred.current) return '—';
    const left = Math.max(0, v - (now - pred.current.at) / 1000);
    return left >= 60 ? `${Math.floor(left / 60)}m ${Math.round(left % 60)}s` : `${left.toFixed(0)}s`;
  };

  const kpis = [
    { label: 'Active beams', v: st.active.toLocaleString(), sub: `of ${st.total.toLocaleString()}`, c: '#4cc9ff', tip: 'Beams transmitting right now: 66 satellites × 48 beams, minus the ones switched off where footprints overlap.', l: 'geometry' as Layer },
    { label: 'Blanked', v: `${((st.blanked / st.total) * 100).toFixed(1)}%`, sub: `${st.blanked.toLocaleString()} · ${st.blanked ? Math.round((st.blankedPolar / st.blanked) * 100) : 0}% above 60°`, c: '#8aa0c4', tip: 'Polar blanking computed live from real orbits: a beam turns off when another satellite is closer to its ground than its own satellite is. The brief cites ~1,018 (32%).', l: 'geometry' as Layer },
    { label: 'Near exhaustion', v: partner ? '—' : st.nearExhaust.toLocaleString(), sub: partner ? 'SNOC only' : `≥ ${EXHAUST * 100}% of channels`, c: '#ff4d6a', tip: 'Beams with at least 90% of channels busy (simulated demand).', l: 'traffic' as Layer },
    { label: 'Idle capacity', v: partner ? '—' : `${st.active ? Math.round((st.idle / st.active) * 100) : 0}%`, sub: partner ? 'SNOC only' : 'beams < 15% busy', c: '#23e5a0', tip: 'Share of active beams under 15% load: room for SBM batches and StratoDirect growth.', l: 'traffic' as Layer },
    { label: 'In eclipse', v: partner ? '—' : `${st.eclipse}`, sub: partner ? 'SNOC only' : 'satellites in shadow', c: '#ffb648', tip: "Satellites in Earth's shadow right now (real sun geometry) running on battery: up to 35.1 minutes per orbit.", l: 'power' as Layer },
  ];

  const pointCountry = sel?.kind === 'point' ? countryAt(grids, sel.lat, sel.lon) : null;
  const beamG = sel?.kind === 'beam' ? sel.g : sel?.kind === 'point' ? serve : -1;
  const beamOpen = !q && !valueOpen && (sel?.kind === 'beam' || sel?.kind === 'point');
  const satOpen = !q && !valueOpen && sel?.kind === 'sat' && !!selSat;

  return (
    <div className="absolute inset-0">
      <SpaceCanvas
        camera={[1.9, 1.3, 3.2]}
        bloom={1.15}
        shift={q || valueOpen || sel ? -Math.min(0.26, 190 / Math.max(600, window.innerWidth - 250)) : 0}
        onPointerMissed={() => {
          if (!q) setSel(null);
        }}
      >
        <Suspense fallback={null}>
          <Earth onEarthClick={(lat, lon) => setSel({ kind: 'point', lat, lon })} onEarthMove={onEarthMove}>
            <BeamGroundOverlays grids={grids} borders={layer === 'borders' || q === 'regulatory' || q === 'partners'} embers={layer === 'rf' || layer === 'borders'} />
            {showSites &&
              [...TELEPORTS.filter((t) => !(partner && t.dod)), ...SNOC].map((g) => (
                <GeoMarker
                  key={g.id}
                  lat={g.lat}
                  lon={g.lon}
                  color={g.snoc ? '#ffd36b' : g.dod ? '#e07bff' : rain && g.id === 'svalbard' ? '#ff4d6a' : '#23e5a0'}
                  size={0.011}
                  onHover={(on) => (on ? showTip(<TipBody title={g.name} accent={g.snoc ? '#ffd36b' : '#23e5a0'} rows={[['Role', g.kind], ...(rain && g.id === 'svalbard' ? ([['Status', 'Ka rain fade: offline']] as [string, string][]) : [])]} foot={g.dod ? 'DoD traffic lands here; hidden in partner view' : 'Feeder-link teleport'} />) : hideTip())}
                />
              ))}
            {showObs &&
              (layer === 'rf' || layer === 'borders' || q === 'regulatory') &&
              OBSERVATORIES.map((o) => (
                <GeoMarker key={o.id} lat={o.lat} lon={o.lon} color="#b79bff" size={0.01} height={0.045} onHover={(on) => (on ? showTip(<TipBody title={o.name} accent="#9d7bff" rows={[['Site', o.kind], ['Protects', '1610.6–1613.8 MHz (OH line)']]} foot="Radio-astronomy quiet zone" />) : hideTip())} />
              ))}
            {sel?.kind === 'point' && <GeoMarker lat={sel.lat} lon={sel.lon} color="#ffd36b" size={0.014} height={0.05} />}
            {route && <GroundRoute rows={route} />}
          </Earth>
        </Suspense>
        <Constellation data={data} colorMode="plane" showLinks={showLinks} showOrbits={showOrbits} selected={selSat?.norad ?? (focusRow !== null ? engine.sats[focusRow].norad : null)} statesRef={statesRef} linksRef={linksRef} onHover={(s) => (s ? showTip(<TipBody title={s.name} accent="#4cc9ff" rows={[['Plane / slot', s.plane ? `P${s.plane} · S${s.slot}` : 'Spare']]} foot={s.role === 'active' ? 'Click for its 48 beams' : 'In-orbit spare: no active beams'} />) : hideTip())} onSelect={selectSat} coreSize={0.9} />
        <BeamField engine={engine} statesRef={statesRef} linksRef={linksRef} focusRow={focusRow} focusBeam={focusBeam} pathBeam={partner ? null : focusBeam} ground={sel?.kind === 'point' ? sel : null} revealKey={layer} />
        <CameraRig />
      </SpaceCanvas>

      {partner && (
        <div className="pointer-events-auto absolute left-1/2 top-[92px] z-20 -translate-x-1/2" onMouseEnter={() => showTip(<TipBody title="Why a partner view?" accent="#ffd36b" rows={[]} foot="Beam load, RF margins, power and routing are operationally sensitive. Research such as the RECORD attack shows paging data can geolocate terminals, so partners see coverage and compliance only. The full digital twin stays in the SNOC." />)} onMouseLeave={hideTip}>
          <div className="glass flex items-center gap-2 rounded-full border-gold/30 px-3.5 py-1.5 text-[11.5px] text-gold">
            <ShieldCheck size={13} /> Partner view: coverage and compliance only. Load, RF, power and routing stay in the SNOC.
          </div>
        </div>
      )}

      {/* Left controls */}
      <div className="pointer-events-none absolute left-5 top-28 z-20 flex max-h-[calc(100vh-300px)] w-[268px] flex-col gap-3 overflow-y-auto pb-1">
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="label">Color beams by</div>
            <Segmented
              size="xs"
              value={partner ? 'partner' : 'snoc'}
              onChange={(v) => {
                const p = v === 'partner';
                setPartner(p);
                if (p) {
                  if (!LAYERS.find((x) => x.id === layer)!.partner) setLayer('geometry');
                  if (q && !QUESTIONS.find((x) => x.id === q)!.partner) setQ(null);
                }
              }}
              options={[
                { value: 'snoc', label: 'SNOC', title: 'Full operator view' },
                { value: 'partner', label: 'Partner', title: 'Sanitized view for the 500+ partners' },
              ]}
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {LAYERS.map((l) => {
              const on = layer === l.id;
              const locked = partner && !l.partner;
              const Icon = l.icon;
              return (
                <button
                  key={l.id}
                  onClick={() => pickLayer(l.id)}
                  onMouseEnter={() => showTip(<TipBody title={l.label} accent={l.color} rows={[['Shows', l.sub]]} foot={locked ? 'Locked in partner view (OPSEC)' : l.basis} />)}
                  onMouseLeave={hideTip}
                  className="relative overflow-hidden rounded-lg px-2 py-1.5 text-left transition"
                  style={{
                    background: on ? `linear-gradient(135deg, ${l.color}30, ${l.color}08)` : 'rgba(255,255,255,0.03)',
                    boxShadow: on ? `inset 0 0 0 1px ${l.color}80, 0 0 18px -6px ${l.color}` : 'inset 0 0 0 1px rgba(255,255,255,0.05)',
                    opacity: locked ? 0.4 : 1,
                  }}
                >
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: on ? '#fff' : '#cfe0ff' }}>
                    <Icon size={12} style={{ color: l.color }} />
                    <span className="truncate">{l.label}</span>
                    {locked && <Lock size={10} className="ml-auto text-slate-400" />}
                  </div>
                  <div className="truncate text-[9.5px] text-slate-400">{l.sub}</div>
                </button>
              );
            })}
          </div>
          <div className="mt-2 text-[10.5px] leading-snug text-slate-500">{layerDef.basis}.</div>

          {layer === 'traffic' && (
            <div className="mt-2 border-t border-white/5 pt-2">
              <Slider label="StratoDirect devices" value={ntnM} min={0} max={5} step={0.25} unit="M" onChange={setNtnM} color="#23e5c8" format={(v) => v.toFixed(2)} hint="What-if: add StratoDirect devices on land and watch beams saturate" />
            </div>
          )}
          {layer === 'backhaul' && (
            <div className="mt-2 border-t border-white/5 pt-2">
              <Toggle on={rain} onChange={setRain} label={<span className="flex items-center gap-1"><CloudRain size={12} /> Ka rain fade at Svalbard</span>} color="#ff4d6a" />
            </div>
          )}
          <div className="mt-2 grid grid-cols-2 gap-x-1 border-t border-white/5 pt-1.5">
            <Toggle on={showLinks} onChange={setShowLinks} label="Crosslinks" color="#9d7bff" />
            <Toggle on={showOrbits} onChange={setShowOrbits} label="Orbits" />
            <Toggle on={showSites} onChange={setShowSites} label="Teleports" color="#23e5a0" />
            <Toggle on={showObs} onChange={setShowObs} label="Observatories" color="#9d7bff" />
          </div>
        </div>

        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="flex items-baseline justify-between">
            <div className="label">Simulation time (UTC)</div>
            <div className="mono text-[12.5px] text-white">{fmtUtc(now).slice(11, 19)}</div>
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <button
              onClick={() => {
                simClock.paused = !simClock.paused;
                setPaused(simClock.paused);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md bg-white/8 text-slate-200 hover:bg-white/15"
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
            {[1, 10, 60, 300].map((s) => (
              <button
                key={s}
                onClick={() => {
                  simClock.speed = s;
                  setSpeed(s);
                }}
                className={`mono h-7 flex-1 rounded-md text-[11px] ${speed === s ? 'bg-iri-500/25 text-iri-200' : 'bg-white/5 text-slate-400 hover:text-slate-200'}`}
              >
                {s}×
              </button>
            ))}
            <button onClick={() => camApi.fly?.(new THREE.Vector3(0.05, 1, 0.05), 3)} title="North Pole: where blanking happens" className="flex h-7 w-7 items-center justify-center rounded-md bg-white/5 text-slate-300 hover:bg-white/10">
              <Compass size={13} />
            </button>
            <button onClick={() => (simClock.t = Date.now())} title="Back to now" className="flex h-7 w-7 items-center justify-center rounded-md bg-white/5 text-slate-300 hover:bg-white/10">
              <Crosshair size={13} />
            </button>
          </div>
        </div>
      </div>

      {/* Right rail: guided questions + spectrum */}
      <div className="pointer-events-none absolute bottom-24 right-5 top-28 z-20 flex w-[300px] flex-col gap-2.5">
        <div className="glass pointer-events-auto min-h-0 overflow-y-auto rounded-xl p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="label">Ask the beams</div>
            <button onClick={() => { setQ(null); setValueOpen(true); }} className="flex items-center gap-1 rounded-md bg-gold/10 px-2 py-0.5 text-[10.5px] font-semibold text-gold hover:bg-gold/20">
              <TrendingUp size={11} /> Why it matters
            </button>
          </div>
          <div className="space-y-1.5">
            {QUESTIONS.map((x) => {
              const locked = partner && !x.partner;
              const on = q === x.id;
              const Icon = x.icon;
              return (
                <button
                  key={x.id}
                  onClick={() => runQuestion(x.id)}
                  onMouseEnter={() => locked && showTip(<TipBody title="SNOC only" accent="#ffd36b" rows={[]} foot="This investigation uses load, RF, power or routing data that the partner view hides." />)}
                  onMouseLeave={hideTip}
                  className="group relative w-full overflow-hidden rounded-lg px-2.5 py-2 text-left transition"
                  style={{
                    background: on ? `linear-gradient(135deg, ${x.color}2a, transparent)` : 'rgba(255,255,255,0.03)',
                    boxShadow: on ? `inset 0 0 0 1px ${x.color}88` : 'inset 0 0 0 1px rgba(255,255,255,0.05)',
                    opacity: locked ? 0.4 : 1,
                  }}
                >
                  {on && <div className="border-beam absolute inset-x-0 top-0 h-[2px]" />}
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md" style={{ background: `${x.color}22`, color: x.color }}>
                      <Icon size={13} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[9px] font-bold uppercase tracking-[0.14em]" style={{ color: x.color }}>
                        {x.n}. {x.who}
                      </div>
                      <div className="text-[11.5px] font-medium leading-snug text-slate-100">{x.ask}</div>
                    </div>
                    {locked ? <Lock size={11} className="shrink-0 text-slate-500" /> : <ArrowRight size={12} className="shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-slate-200" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <div className="label">L-band spectrum · live</div>
            <span className="mono text-[9.5px] text-slate-500">{focusBeam !== null && focusBeam >= 0 ? `Beam ${(focusBeam % 48) + 1}` : 'network average'}</span>
          </div>
          <SpectrumStrip engine={engine} beam={partner ? null : focusBeam} />
        </div>
      </div>

      {/* KPI strip */}
      <div className="pointer-events-none absolute bottom-5 left-5 z-20 flex flex-col gap-2">
        <div className="pointer-events-auto flex gap-2">
          {kpis.map((k) => (
            <button
              key={k.label}
              onClick={() => pickLayer(k.l)}
              onMouseEnter={() => showTip(<TipBody title={k.label} accent={k.c} rows={[]} foot={k.tip} />)}
              onMouseLeave={hideTip}
              className="glass rounded-xl px-3.5 py-2 text-left"
            >
              <div className="label">{k.label}</div>
              <div className="mono text-[20px] font-semibold leading-tight" style={{ color: k.c, textShadow: `0 0 16px ${k.c}66` }}>
                {k.v}
              </div>
              <div className="text-[10px] text-slate-500">{k.sub}</div>
            </button>
          ))}
        </div>
        <div className="glass pointer-events-auto rounded-lg px-3 py-1.5">
          <LayerLegend layer={layer} />
        </div>
        <div className="text-[11px] text-slate-500">Click Earth to pin a point and follow its handovers · click a satellite for its 48 beams</div>
      </div>

      {/* Beam / ground point drawer */}
      <DetailPanel
        open={beamOpen}
        onClose={() => setSel(null)}
        tone={beamG >= 0 && engine.blanked[beamG] ? 'muted' : 'info'}
        title={beamG >= 0 ? `Beam ${(beamG % 48) + 1} · ${engine.sats[(beamG / 48) | 0].name}` : 'No beam overhead'}
        subtitle={
          sel?.kind === 'point'
            ? `Serving ${fmtLatLon(sel.lat, sel.lon)}${pointCountry ? ` · ${pointCountry.name}` : ''}${nearestHotspot(sel.lat, sel.lon) ? ` · ${nearestHotspot(sel.lat, sel.lon)!.name}` : ''}`
            : beamG >= 0
              ? `Tier ${BEAM_LAYOUT[beamG % 48].tier} · panel ${BEAM_LAYOUT[beamG % 48].panel + 1} · now over ${fmtLatLon(engine.lat[beamG], engine.lon[beamG])}`
              : ''
        }
        badge={beamG >= 0 && <BeamPill engine={engine} g={beamG} partner={partner} />}
      >
        {beamG >= 0 && (
          <BeamDetail
            engine={engine}
            grids={grids}
            g={beamG}
            partner={partner}
            point={sel?.kind === 'point' ? sel : null}
            countdown={countdown}
            pred={pred.current}
            handovers={handovers}
            onPick={(g) => setSel({ kind: 'beam', g })}
            onTwin={() => openTwin(engine.sats[(beamG / 48) | 0].norad)}
            onLayer={pickLayer}
            beamRows={beamRows}
            ntnM={ntnM}
          />
        )}
        {beamG < 0 && sel?.kind === 'point' && <Callout tone="warn" title="Between beams">This point sits in a brief gap between footprints at this instant. StratoSignal terminals ride through it; watch the countdown.</Callout>}
      </DetailPanel>

      {/* Satellite drawer */}
      <DetailPanel
        open={satOpen}
        onClose={() => setSel(null)}
        tone={selRow >= 0 && engine.fault[selRow * 48 + 30] ? 'bad' : 'info'}
        title={selSat?.name}
        subtitle={selSat && `Plane ${selSat.plane} · Slot ${selSat.slot} · NORAD ${selSat.norad}`}
        badge={selRow >= 0 && <Pill tone={engine.eclipse[selRow] ? 'violet' : 'gold'} pulse>{engine.eclipse[selRow] ? `In eclipse · ${engine.eclMin[selRow].toFixed(0)} min` : 'Sunlit'}</Pill>}
      >
        {selSat && selRow >= 0 && (
          <SatBeams engine={engine} row={selRow} partner={partner} onPick={(g) => setSel({ kind: 'beam', g })} onTwin={() => openTwin(selSat.norad)} beamRows={beamRows} />
        )}
      </DetailPanel>

      {q && <QuestionDrawer key={runKey} id={q} runKey={runKey} ctx={ctx} onClose={() => { setQ(null); setRoute(null); }} />}
      <ValuePanel open={valueOpen} onClose={() => setValueOpen(false)} onAsk={(id) => runQuestion(id)} partner={partner} />
    </div>
  );
}

function BeamPill({ engine, g, partner }: { engine: BeamEngine; g: number; partner: boolean }) {
  if (engine.blanked[g]) return <Pill tone="muted">Blanked · overlap</Pill>;
  if (engine.fault[g]) return <Pill tone="bad" pulse>Element dropouts</Pill>;
  if (!partner && engine.occ[g] >= EXHAUST) return <Pill tone="bad" pulse>Near exhaustion</Pill>;
  if (engine.border[g] === 2 || engine.border[g] === 3) return <Pill tone="bad">Restricted territory</Pill>;
  return <Pill tone="ok" pulse>Active</Pill>;
}

function MixBars({ mix }: { mix: { k: keyof typeof SERVICE; v: number }[] }) {
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full">
        {mix.map((m) => (
          <div key={m.k} style={{ width: `${m.v * 100}%`, background: SERVICE[m.k].color, boxShadow: `0 0 8px ${SERVICE[m.k].color}` }} />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] text-slate-300">
        {mix.slice(0, 6).map((m) => (
          <span key={m.k} className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: SERVICE[m.k].color }} />
            {SERVICE[m.k].label} <span className="mono text-slate-500">{Math.round(m.v * 100)}%</span>
            {SERVICE[m.k].safety && <ShieldCheck size={10} className="text-gold" />}
          </span>
        ))}
      </div>
    </div>
  );
}

function BeamDetail({
  engine,
  grids,
  g,
  partner,
  point,
  countdown,
  pred,
  handovers,
  onPick,
  onTwin,
  onLayer,
  beamRows,
  ntnM,
}: {
  engine: BeamEngine;
  grids: BeamGrids;
  g: number;
  partner: boolean;
  point: { lat: number; lon: number } | null;
  countdown: (v: number | null | undefined) => string;
  pred: { nextBeam: number | null; nextSat: number | null; nextSatName: string | null } | null;
  handovers: Handover[];
  onPick: (g: number) => void;
  onTwin: () => void;
  onLayer: (l: Layer) => void;
  beamRows: (g: number) => [string, string][];
  ntnM: number;
}) {
  const row = (g / BEAMS_PER_SAT) | 0;
  const lat = engine.lat[g];
  const lon = engine.lon[g];
  const mix = serviceMixAt(lat, lon, grids.land[gridIdx(lat, lon)] === 1, ntnM / 10);
  const path = engine.pathFrom(row);
  return (
    <>
      {point && (
        <Section title="Your pinned point · live handovers">
          <MetricGrid
            items={[
              { label: 'Next beam handover', value: countdown(pred?.nextBeam), unit: 'sim', tone: 'gold', hint: 'Predicted from the geometry: every satellite advanced along its orbit and the Earth rotated underneath' },
              { label: 'Next satellite', value: countdown(pred?.nextSat), unit: pred?.nextSatName?.replace('STRATOSIGNAL ', 'IRD-') ?? '', tone: 'info' },
            ]}
          />
          <div className="mt-2 flex min-h-[26px] flex-wrap gap-1">
            {handovers.length === 0 && <span className="text-[11px] text-slate-500">Handovers appear here as the beams sweep past (~6.65 km/s ground speed).</span>}
            {handovers.map((h) => (
              <span key={h.at} className="mono animate-[plan-in_.35s_ease-out] rounded-md px-1.5 py-0.5 text-[10px]" style={{ background: h.sat ? '#9d7bff22' : '#4cc9ff1a', color: h.sat ? '#c9b6ff' : '#8fe3ff' }}>
                {fmtUtc(h.at).slice(11, 19)} · {h.sat ? 'SAT ' : ''}B{(h.from % 48) + 1}→B{(h.to % 48) + 1}
              </span>
            ))}
          </div>
        </Section>
      )}
      {!partner ? (
        <MetricGrid
          items={[
            { label: 'Occupancy', value: engine.blanked[g] ? '—' : Math.round(engine.occ[g] * 100), unit: '%', tone: engine.occ[g] >= EXHAUST ? 'bad' : engine.occ[g] > 0.7 ? 'warn' : 'ok' },
            { label: 'SNR', value: engine.blanked[g] ? '—' : engine.snr[g].toFixed(1), unit: 'dB', tone: engine.snr[g] < 7 ? 'bad' : engine.snr[g] < 10 ? 'warn' : 'ok' },
            { label: 'Satellite power', value: Math.round(engine.soc[row] * 100), unit: engine.eclipse[row] ? '% · eclipse' : '% · sunlit', tone: engine.soc[row] < 0.82 ? 'warn' : 'ok' },
            { label: 'Hops to teleport', value: engine.hops[row] < 0 ? 'none' : engine.hops[row], unit: path.teleport ? `→ ${path.teleport.name.split(',')[0]}` : '', tone: engine.hops[row] < 0 ? 'bad' : 'info' },
          ]}
        />
      ) : (
        <KV rows={beamRows(g).length ? beamRows(g) : [['Coverage', 'Active']]} />
      )}
      {!partner && !engine.blanked[g] && (
        <Section title="Service mix in this beam" right={<button onClick={() => onLayer('traffic')} className="text-[10.5px] text-iri-300 hover:text-iri-200">Traffic layer</button>}>
          <MixBars mix={mix} />
          <div className="mt-1.5 text-[10.5px] text-slate-500">GMDSS and AMS(R)S safety traffic pre-empts other calls when the beam is full.</div>
        </Section>
      )}
      {!partner && (
        <Section title="Traffic path right now">
          <div className="flex flex-wrap items-center gap-1 text-[11px]">
            <span className="rounded bg-gold/15 px-1.5 py-0.5 text-gold">Beam {(g % 48) + 1}</span>
            {path.rows.map((r, i) => (
              <span key={r} className="inline-flex items-center gap-1">
                <ArrowRight size={10} className="text-slate-500" />
                <span className="mono rounded bg-white/5 px-1.5 py-0.5 text-slate-200">{engine.sats[r].name.replace('STRATOSIGNAL ', 'IRD-')}</span>
                {i === 0 && path.rows.length > 1 && <span className="text-[9.5px] text-slate-500">Ka crosslink</span>}
              </span>
            ))}
            <ArrowRight size={10} className="text-slate-500" />
            <span className="rounded bg-ok/15 px-1.5 py-0.5 text-ok">{path.teleport ? path.teleport.name : 'no gateway in reach'}</span>
          </div>
        </Section>
      )}
      <Section title={`${engine.sats[row].name} · 48-beam antenna`}>
        <div className="flex justify-center">
          <BeamArray engine={engine} row={row} focus={g} onPick={onPick} describe={beamRows} size={280} />
        </div>
      </Section>
      {engine.fault[g] === 1 && (
        <Callout tone="bad" icon={<Wrench size={13} />} title="Main Mission Antenna element dropouts">
          Beam 31 on this spacecraft is losing transmit elements; calls in its footprint drop. Same fault the Digital Twin flags.
          <button onClick={onTwin} className="mt-1.5 flex items-center gap-1 text-[11.5px] font-semibold text-iri-200 hover:text-white">
            Open digital twin <ArrowRight size={11} />
          </button>
        </Callout>
      )}
      <div className="text-[10.5px] text-slate-500">Beam geometry and blanking from real orbits (SGP4). Load, SNR, battery and service mix are simulated.</div>
    </>
  );
}

function SatBeams({ engine, row, partner, onPick, onTwin, beamRows }: { engine: BeamEngine; row: number; partner: boolean; onPick: (g: number) => void; onTwin: () => void; beamRows: (g: number) => [string, string][] }) {
  let active = 0;
  let busy = 0;
  let occ = 0;
  for (let b = 0; b < 48; b++) {
    const g = row * 48 + b;
    if (engine.blanked[g]) continue;
    active++;
    occ += engine.occ[g];
    if (engine.occ[g] >= EXHAUST) busy++;
  }
  const fault = engine.fault[row * 48 + 30] === 1;
  return (
    <>
      <MetricGrid
        items={[
          { label: 'Beams on', value: active, unit: '/ 48', tone: 'info' },
          { label: 'Blanked', value: 48 - active, unit: 'overlap', tone: 'muted' },
          { label: 'Avg load', value: partner ? '—' : Math.round((occ / Math.max(1, active)) * 100), unit: partner ? 'SNOC only' : `% · ${busy} hot`, tone: busy ? 'warn' : 'ok' },
          { label: 'Battery', value: partner ? '—' : Math.round(engine.soc[row] * 100), unit: partner ? 'SNOC only' : '%', tone: engine.soc[row] < 0.82 ? 'warn' : 'ok' },
        ]}
      />
      <div className="flex justify-center">
        <BeamArray engine={engine} row={row} focus={null} onPick={onPick} describe={beamRows} size={320} />
      </div>
      {fault && (
        <Callout tone="bad" icon={<Wrench size={13} />} title="Beam 31 element dropouts">
          Predictive maintenance flags this spacecraft's Main Mission Antenna. Neighboring satellites can cover with beams that are normally blanked.
        </Callout>
      )}
      <div className="flex gap-2">
        <button onClick={onTwin} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-iri-500/20 py-2 text-[12px] font-medium text-iri-200 hover:bg-iri-500/30">
          <Wrench size={13} /> Open digital twin
        </button>
      </div>
      <Callout tone="info" icon={<SatIcon size={13} />} title="Why beams switch off">
        Near the poles all six planes converge and footprints pile up. StratoSignal turns off the overlapping beams to save power and avoid self-interference. Click the compass to look down on the North Pole.
      </Callout>
      <div className="flex items-center gap-1 text-[10.5px] text-slate-500">
        <MapPin size={11} /> Tier 1 beams (16, 32, 48) sit under the spacecraft; tier 4 beams reach the 8.2° horizon.
      </div>
    </>
  );
}
