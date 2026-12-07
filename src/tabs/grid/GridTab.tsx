import { useCallback, useEffect, useMemo, useState } from 'react';
import { GeoJsonLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { Layer, PickingInfo } from '@deck.gl/core';
import * as topo from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { Feature, FeatureCollection } from 'geojson';
import * as h3 from 'h3-js';
import { CloudLightning, ClipboardCheck, Play, RotateCcw, RadioTower, Satellite, AlertTriangle, Users, DollarSign, Activity, Wind } from 'lucide-react';
import { AnimatedDeckMap, flyTo, hexToRgb, type ViewState } from '@/engines/map/DeckMap';
import { loadJson, useJson } from '@/lib/data';
import { useDebounced } from '@/lib/useDebounced';
import { DetailPanel, Pill, Section, MetricGrid, Callout, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Toggle, Loading, Kpi, Legend, Segmented } from '@/ui/kit';
import { MarketplaceCallout, SimBadge } from '@/ui/Sources';
import { EChart } from '@/ui/EChart';
import { MlPanel } from '@/ui/MlPanel';
import { RunLog, useRunLog } from '@/ui/RunLog';
import { ActionPlan } from '@/ui/ActionPlan';
import { useModel } from '@/ml/models';
import { fmtCompact, fmtInt, fmtLatLon } from '@/lib/format';
import { clamp } from '@/lib/rand';
import { prepCells, type County, type TowerCell } from './cells';
import { simulateHurricane, peopleAffected, hurricaneHour, trackFor, stormTrack, LANDFALLS, CATEGORY_MPH, type HurricaneCell, type HurricaneParams } from './hurricane';
import { simulateQuake, loadUsgs, quakeHour, defaultAftershocks, FAULTS, type Fault, type QuakeCell, type QuakeParams, type UsgsQuake } from './quake';
import { hurricaneLayers, hurricanePreview, quakeLayers } from './scenarioLayers';
import { HurricaneControls, QuakeControls, defaultHurricane, fromFault } from './ScenarioControls';
import { hurricanePlan, quakePlan } from './actionPlan';

interface Ev {
  id: string;
  t: string;
  nm: string;
  dt: string;
  lat: number;
  lon: number;
  cc: string;
  src: string;
  al: string;
  city: string | null;
  st: string | null;
}
interface TowerHex {
  h: string;
  n: number;
  lat?: number;
  lon?: number;
}

type Mode = 'hurricane' | 'quake';
interface GridRun {
  mode: Mode;
  hp: HurricaneParams;
  qp: QuakeParams;
  faultId: Fault['id'] | null;
}

const EV_TYPE: Record<string, { name: string; color: string }> = {
  FL: { name: 'Flood', color: '#1fa2ff' },
  SW: { name: 'Severe weather', color: '#ffd36b' },
  EQ: { name: 'Earthquake', color: '#ff8a3d' },
  TC: { name: 'Tropical cyclone', color: '#ff4d6a' },
  DR: { name: 'Drought', color: '#c58b4b' },
  TN: { name: 'Tsunami', color: '#23e5c8' },
  ET: { name: 'Extreme temperature', color: '#ff6bd5' },
  Misc: { name: 'Other alert', color: '#9d7bff' },
};

const HURRICANE_LABELS: Record<string, string> = {
  PEAK_WIND_MPH: 'Peak wind',
  HOURS_HURRICANE: 'Hours ≥ 74 mph',
  HOURS_TROPICAL: 'Hours ≥ 39 mph',
  CFLD_RISK: 'Coastal flood (FEMA)',
  HRCN_RISK: 'Hurricane risk (FEMA)',
  RESILIENCE: 'Resilience (FEMA)',
  TOWER_LOG: 'Tower density',
  BACKUP_HOURS: 'Backup power',
};
const QUAKE_LABELS: Record<string, string> = {
  MMI: 'Shaking (MMI)',
  MAGNITUDE: 'Magnitude',
  STRONG_AFTERSHOCKS: 'Strong aftershocks',
  SOIL_AMP: 'Soil amplification',
  ERQK_RISK: 'Quake risk (FEMA)',
  RESILIENCE: 'Resilience (FEMA)',
  TOWER_LOG: 'Tower density',
  BACKUP_HOURS: 'Backup power',
};

function riskColor(r: number | null): [number, number, number, number] {
  if (r === null) return [20, 30, 50, 140];
  const stops: [number, [number, number, number]][] = [
    [0, [10, 30, 70]],
    [40, [40, 70, 170]],
    [70, [140, 80, 220]],
    [90, [230, 70, 150]],
    [100, [255, 77, 106]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (r <= stops[i][0]) {
      const [a, ca] = stops[i - 1];
      const [b, cb] = stops[i];
      const t = (r - a) / (b - a);
      return [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t, 190];
    }
  }
  return [255, 77, 106, 200];
}

const INITIAL: ViewState = { longitude: -94, latitude: 37.5, zoom: 3.55, pitch: 0, bearing: 0 };
/** Scenario playback: 0..100 over ~25 s, mapped onto scenario hours by hurricaneHour / quakeHour. */
const SCENARIO_LOOP = { start: 0, end: 100, speed: 4, once: true };
const IDLE_LOOP = { start: 0, end: 1e6, speed: 1 };

/** View that frames the whole projected storm track in the open map area between the side panels. */
function fitPath(h: HurricaneParams): ViewState {
  const t = stormTrack(h).track;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [lon, lat] of t) {
    x0 = Math.min(x0, lon);
    x1 = Math.max(x1, lon);
    y0 = Math.min(y0, lat);
    y1 = Math.max(y1, lat);
  }
  const freeW = Math.max(360, window.innerWidth - 260 - 380 - 380);
  const freeH = Math.max(320, window.innerHeight - 200);
  const ppd = (z: number) => (512 * 2 ** z) / 360;
  const zx = Math.log2((freeW * 0.85) / ((x1 - x0 + 1) * ppd(0)));
  const zy = Math.log2((freeH * 0.85) / ((y1 - y0 + 1) * 1.18 * ppd(0)));
  return flyTo((x0 + x1) / 2, (y0 + y1) / 2, Math.max(3.6, Math.min(6.4, Math.min(zx, zy))));
}

const catOf = (mph: number) => (mph >= 157 ? 5 : mph >= 130 ? 4 : mph >= 111 ? 3 : mph >= 96 ? 2 : mph >= 74 ? 1 : 0);

export default function GridTab() {
  const { data: fema } = useJson<Record<string, County>>('/data/mkt/fema-nri-counties.json');
  const { data: events } = useJson<Ev[]>('/data/mkt/ambee-events.json');
  const { data: towers } = useJson<TowerHex[]>('/data/mkt/towers-hex.json');
  const { data: cellsR5 } = useJson<TowerCell[]>('/data/mkt/towers-r5.json');
  const mHur = useModel('hurricane');
  const mRes = useModel('restore');
  const mEq = useModel('quake');
  const [counties, setCounties] = useState<FeatureCollection | null>(null);
  const [states, setStates] = useState<FeatureCollection | null>(null);
  const [showEvents, setShowEvents] = useState(true);
  const [showTowers, setShowTowers] = useState(false);
  const [evFilter, setEvFilter] = useState<string | null>(null);
  const [sel, setSel] = useState<{ kind: 'county'; fips: string } | { kind: 'event'; e: Ev } | null>(null);
  const [fly, setFly] = useState<ViewState | null>(null);

  const [mode, setMode] = useState<Mode>('hurricane');
  const [active, setActive] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [progress, setProgress] = useState(0);
  const [hp, setHp] = useState<HurricaneParams>(() => defaultHurricane('tallahassee'));
  const [faultId, setFaultId] = useState<Fault['id'] | null>('hayward');
  const [qp, setQp] = useState<QuakeParams>(() => fromFault(FAULTS[1]));
  const hpD = useDebounced(hp);
  const qpD = useDebounced(qp);
  const [selHex, setSelHex] = useState<string | null>(null);
  const [usgs, setUsgs] = useState<UsgsQuake[] | null>(null);
  const [usgsErr, setUsgsErr] = useState<string | null>(null);
  const [replayNote, setReplayNote] = useState<string | null>(null);
  const [planHidden, setPlanHidden] = useState(false);
  // Zoomed in on the path preview (before a run), so further slider drags don't keep re-flying the camera.
  const [previewing, setPreviewing] = useState(false);
  const { runs, add: addRun, clear: clearRuns } = useRunLog<GridRun>('grid');

  useEffect(() => {
    loadJson<Topology>('/data/geo/us-counties-10m.json').then((t) => setCounties(topo.feature(t, t.objects.counties as GeometryCollection) as unknown as FeatureCollection));
    loadJson<Topology>('/data/geo/us-states-10m.json').then((t) => setStates(topo.feature(t, t.objects.states as GeometryCollection) as unknown as FeatureCollection));
  }, []);

  useEffect(() => {
    if (mode !== 'quake' || usgs) return;
    loadUsgs()
      .then(setUsgs)
      .catch((e) => setUsgsErr(String(e.message ?? e)));
  }, [mode, usgs]);

  const gulf = useMemo(() => (cellsR5 && fema ? prepCells(cellsR5, fema, 'GULF') : []), [cellsR5, fema]);
  const ca = useMemo(() => (cellsR5 && fema ? prepCells(cellsR5, fema, 'CA') : []), [cellsR5, fema]);
  // One sim per settled settings change (~5 ms); frames only compare against the clock.
  const hsim = useMemo(() => (mode === 'hurricane' && mHur && mRes && gulf.length ? simulateHurricane(hpD, gulf, mHur, mRes) : null), [mode, hpD, gulf, mHur, mRes]);
  const qsim = useMemo(() => (mode === 'quake' && mEq && ca.length ? simulateQuake(qpD, ca, mEq) : null), [mode, qpD, ca, mEq]);
  const sim = mode === 'hurricane' ? hsim : qsim;
  const hourAt = useCallback((t: number) => (mode === 'hurricane' ? (hsim ? hurricaneHour(t, hsim) : 0) : qsim ? quakeHour(t, qsim.totalH) : 0), [mode, hsim, qsim]);
  const hour = active && sim ? hourAt(progress) : 0;
  // The response plan appears once playback reaches the end; it costs one extra what-if sim (~10 ms), so only then.
  const done = active && progress >= 99.9;
  const plan = useMemo(() => {
    if (!done) return null;
    if (mode === 'hurricane') return hsim && mHur && mRes ? hurricanePlan(hsim, gulf, mHur, mRes) : null;
    return qsim && mEq ? quakePlan(qsim, ca, mEq) : null;
  }, [done, mode, hsim, qsim, gulf, ca, mHur, mRes, mEq]);

  const recent = useMemo(() => (events ?? []).filter((e) => e.dt >= '2025-11-01' && (!evFilter || e.t === evFilter)), [events, evFilter]);
  const evCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of (events ?? []).filter((x) => x.dt >= '2025-11-01')) m.set(e.t, (m.get(e.t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [events]);
  const usTowers = useMemo(() => {
    if (!towers) return [];
    return towers
      .map((t) => {
        const [lat, lon] = h3.cellToLatLng(t.h);
        return { ...t, lat, lon };
      })
      .filter((t) => t.lat > 23 && t.lat < 50 && t.lon > -126 && t.lon < -66);
  }, [towers]);
  const totals = useMemo(() => {
    if (!fema) return { eal: 0, pop: 0, veryHigh: 0 };
    const v = Object.values(fema);
    return { eal: v.reduce((s, c) => s + (c.eal || 0), 0), pop: v.reduce((s, c) => s + (c.pop || 0), 0), veryHigh: v.filter((c) => c.rt === 'Very High').length };
  }, [fema]);
  const topCounties = useMemo(() => (fema ? Object.entries(fema).filter(([, c]) => c.risk !== null).sort((a, b) => (b[1].risk ?? 0) - (a[1].risk ?? 0)).slice(0, 8) : []), [fema]);

  // Scenario read-outs at the current hour (progress ticks at 4 Hz).
  const now = useMemo(() => {
    if (!sim || !active) return { towers: 0, people: 0 };
    const h = hour;
    const isDown = (k: HurricaneCell | QuakeCell) => k.offline && h >= k.failH && ('restoreH' in k ? h < k.failH + k.restoreH : true);
    const cells = (sim.cells as (HurricaneCell | QuakeCell)[]).map((k) => ({ c: k.c, down: isDown(k) }));
    return { towers: cells.reduce((s, k) => s + (k.down ? k.c.n : 0), 0), people: peopleAffected(cells) };
  }, [sim, active, hour]);

  // Cell shown in the ML panel: the clicked one, else the most exposed (P x towers).
  const focus = useMemo(() => {
    if (!sim) return null;
    const cells = sim.cells as (HurricaneCell | QuakeCell)[];
    const picked = selHex ? cells.find((k) => k.c.h === selHex) : undefined;
    if (picked) return picked;
    let best = cells[0];
    for (const k of cells) if (k.p * k.c.n > best.p * best.c.n) best = k;
    return best;
  }, [sim, selHex]);
  const topRows = useCallback(() => {
    if (!sim || !focus) return [];
    const rest = (sim.cells as (HurricaneCell | QuakeCell)[])
      .filter((k) => k !== focus && k.p > 0.02)
      .sort((a, b) => b.p * b.c.n - a.p * a.c.n)
      .slice(0, 24);
    return [focus, ...rest].map((k) => k.row);
  }, [sim, focus]);

  const countyTip = useCallback(
    (f: Feature | undefined) => {
      if (!f || !fema) return hideTip();
      const c = fema[String(f.id)];
      if (!c) return hideTip();
      showTip(
        <TipBody
          title={`${c.c}, ${c.s}`}
          accent={`rgb(${riskColor(c.risk).slice(0, 3).join(',')})`}
          rows={[
            ['Risk score', c.risk !== null ? `${c.risk} · ${c.rt}` : '—'],
            ['Population', fmtInt(c.pop)],
            ['Expected annual loss', `$${fmtCompact(c.eal)}`],
            ['Hurricane risk', c.hrcn !== null ? String(c.hrcn) : '—'],
          ]}
          foot="FEMA NRI via Snowflake Marketplace — click for detail"
        />,
      );
    },
    [fema],
  );

  const hurTip = useCallback((k: HurricaneCell | undefined) => {
    if (!k) return hideTip();
    showTip(
      <TipBody
        title={k.c.county ? `${k.c.county.c}, ${k.c.county.s}` : 'Tower cell'}
        accent={k.offline ? '#ff4d6a' : '#4cc9ff'}
        rows={[
          ['Cell towers', fmtInt(k.c.n)],
          ['Peak wind', `${Math.round(k.peak)} mph · ${k.hHur} h hurricane-force`],
          ['P(offline) · Snowflake ML', `${Math.round(k.p * 100)}%`],
          ['Outcome', k.offline ? `off air at H+${k.failH} · back ~${Math.round(k.restoreH)} h later` : 'stays up'],
        ]}
        foot="Click to inspect in the Snowflake ML panel"
      />,
    );
  }, []);
  const eqTip = useCallback((k: QuakeCell | undefined) => {
    if (!k) return hideTip();
    showTip(
      <TipBody
        title={k.c.county ? `${k.c.county.c}, ${k.c.county.s}` : 'Tower cell'}
        accent={k.offline ? '#ff4d6a' : '#ffd36b'}
        rows={[
          ['Cell towers', fmtInt(k.c.n)],
          ['Shaking', `MMI ${k.mmi.toFixed(1)}${k.strong ? ` · ${k.strong} strong aftershocks` : ''}`],
          ['P(offline) · Snowflake ML', `${Math.round(k.p * 100)}%`],
          ['Outcome', k.offline ? (k.failH === 0 ? 'down in the mainshock' : `down at +${k.failH.toFixed(1)} h`) : 'stays up'],
        ]}
        foot="Click to inspect in the Snowflake ML panel"
      />,
    );
  }, []);
  const usgsTip = useCallback((q: UsgsQuake | undefined) => {
    if (!q) return hideTip();
    showTip(<TipBody title={`M${q.mag.toFixed(1)} · ${q.place}`} accent="#9d7bff" rows={[['When', new Date(q.time).toLocaleString('en-US')], ['Depth', `${q.depth.toFixed(1)} km`], ['Source', 'USGS (live)']]} foot="Click to replay it as the scenario" />);
  }, []);

  const flyToScenario = useCallback((m: Mode, h: HurricaneParams, q: QuakeParams) => {
    if (m === 'hurricane') {
      const lf = LANDFALLS.find((l) => l.id === h.landfall)!;
      setFly(flyTo(lf.lon, lf.lat + 1.2, 5.3, { pitch: 30 }));
    } else setFly(flyTo(q.lon, q.lat, q.lat < 35 ? 6.6 : 7.3, { pitch: 30 }));
  }, []);

  const run = (m: Mode = mode, h: HurricaneParams = hp, q: QuakeParams = qp, f: Fault['id'] | null = faultId) => {
    setActive(true);
    setProgress(0);
    setPlanHidden(false);
    setRunKey((k) => k + 1);
    setSelHex(null);
    flyToScenario(m, h, q);
    // Log with the exact settings (not the debounced ones), scored now.
    if (m === 'hurricane' && mHur && mRes) {
      const s = simulateHurricane(h, gulf, mHur, mRes);
      const lf = LANDFALLS.find((l) => l.id === h.landfall)!;
      addRun({
        title: `Hurricane · ${lf.name}`,
        outcome: `${fmtCompact(s.peakOfflineTowers)} towers down`,
        tone: s.peakOfflineTowers / s.towersTotal > 0.25 ? 'bad' : 'warn',
        facts: [
          ['Cat', String(h.category)],
          ['path', trackFor(lf, h).track.analog],
          ['fwd', `${h.fwdMph}mph`],
          ['size', `${h.r34Mi}mi`],
          ['backup', `${h.backupH}h`],
        ],
        state: { mode: m, hp: h, qp: q, faultId: f },
      });
    } else if (m === 'quake' && mEq) {
      const s = simulateQuake(q, ca, mEq);
      const down = s.cells.filter((k) => k.offline).reduce((a, k) => a + k.c.n, 0);
      addRun({
        title: `Quake · ${q.label}`,
        outcome: `${fmtCompact(down)} towers down`,
        tone: down / s.towersTotal > 0.25 ? 'bad' : 'warn',
        facts: [
          ['M', q.mag.toFixed(1)],
          ['depth', `${q.depthKm}km`],
          ['aftershocks', String(q.aftershocks)],
          ['soil', `×${q.soil}`],
          ['backup', `${q.backupH}h`],
        ],
        state: { mode: m, hp: h, qp: q, faultId: f },
      });
    }
  };

  const changeMode = (m: Mode) => {
    setMode(m);
    setSelHex(null);
    if (active) {
      setProgress(0);
      setRunKey((k) => k + 1);
      flyToScenario(m, hp, qp);
    }
  };
  const changeHp = (h: HurricaneParams) => {
    if (active && h.landfall !== hp.landfall) flyToScenario('hurricane', h, qp);
    // Before a run: the first path tweak (or a new landfall) zooms to the projected path so you can see what you steer.
    const pathChanged = h.landfall !== hp.landfall || h.track !== hp.track || h.heading !== hp.heading || (h.bend ?? 0) !== (hp.bend ?? 0);
    if (!active && pathChanged && (!previewing || h.landfall !== hp.landfall)) {
      setFly(fitPath(h));
      setPreviewing(true);
    }
    setHp(h);
  };
  const changeQp = (q: QuakeParams) => {
    if (active && (q.lat !== qp.lat || q.lon !== qp.lon)) flyToScenario('quake', hp, q);
    setReplayNote(null);
    setQp(q);
  };
  const replayUsgs = (q: UsgsQuake) => {
    // Strike from the nearest preset fault; magnitude floored at the model's training range.
    const near = FAULTS.slice().sort((a, b) => Math.hypot(a.lat - q.lat, a.lon - q.lon) - Math.hypot(b.lat - q.lat, b.lon - q.lon))[0];
    const mag = Math.max(4.5, Math.round(q.mag * 10) / 10);
    const next: QuakeParams = { ...qp, lat: q.lat, lon: q.lon, strike: near.strike, mag, depthKm: clamp(Math.round(q.depth), 4, 20), aftershocks: defaultAftershocks(mag), label: `USGS M${q.mag.toFixed(1)} ${q.place}` };
    setFaultId(null);
    setQp(next);
    setReplayNote(q.mag < 4.5 ? `Real event: M${q.mag.toFixed(1)}. Replayed at M4.5, the smallest the model was trained on — drag Magnitude to ask "what if it were bigger?"` : `Real event: M${q.mag.toFixed(1)}, ${q.depth.toFixed(0)} km deep, ${new Date(q.time).toLocaleDateString('en-US')}.`);
    setMode('quake');
    run('quake', hp, next, null);
  };
  const restoreRun = (r: GridRun) => {
    setMode(r.mode);
    setHp(r.hp);
    setQp(r.qp);
    setFaultId(r.faultId);
    run(r.mode, r.hp, r.qp, r.faultId);
  };

  const build = useCallback(
    (time: number) => {
      const layers: Layer[] = [];
      if (counties && fema) {
        layers.push(
          new GeoJsonLayer({
            id: 'counties',
            data: counties,
            filled: true,
            stroked: true,
            getFillColor: (f: Feature) => {
              const c = fema[String(f.id)];
              const base = riskColor(c?.risk ?? null);
              if (sel?.kind === 'county' && sel.fips === String(f.id)) return [255, 255, 255, 230];
              // Dim the choropleth under an active scenario so the cells read clearly.
              return active ? [base[0] * 0.55, base[1] * 0.55, base[2] * 0.6, 150] : base;
            },
            getLineColor: [8, 16, 31, 160],
            lineWidthMinPixels: 0.3,
            pickable: true,
            autoHighlight: true,
            highlightColor: [255, 255, 255, 70],
            onHover: (i: PickingInfo<Feature>) => countyTip(i.object),
            onClick: (i: PickingInfo<Feature>) => i.object && setSel({ kind: 'county', fips: String(i.object.id) }),
            updateTriggers: { getFillColor: [sel?.kind === 'county' ? sel.fips : null, active] },
          }),
        );
      }
      if (states) {
        layers.push(new GeoJsonLayer({ id: 'states', data: states, filled: false, stroked: true, getLineColor: [140, 200, 255, 110], lineWidthMinPixels: 0.9 }));
      }
      if (showTowers && !active) {
        layers.push(
          new ScatterplotLayer<TowerHex>({
            id: 'us-tower-dots',
            data: usTowers,
            getPosition: (d) => [d.lon!, d.lat!],
            getRadius: (d) => 1.5 + Math.log10(d.n + 1) * 1.6,
            radiusUnits: 'pixels',
            getFillColor: [76, 201, 255, 220],
            stroked: true,
            getLineColor: [180, 235, 255, 90],
            lineWidthMinPixels: 0.6,
            pickable: true,
            onHover: (i: PickingInfo<TowerHex>) => {
              const t = i.object;
              if (!t) return hideTip();
              showTip(<TipBody title="Terrestrial towers" accent="#4cc9ff" rows={[['Cell towers in cell', fmtInt(t.n)], ['H3 cell', t.h], ['Source', 'OpenCelliD (Marketplace)']]} />);
            },
          }),
        );
      }
      if (!active && mode === 'hurricane') layers.push(...hurricanePreview(hp, time));
      if (active && mode === 'hurricane' && hsim) {
        layers.push(...hurricaneLayers(hsim, hp, hurricaneHour(time, hsim), time, selHex, hurTip, (k) => setSelHex(k.c.h)));
      }
      if (active && mode === 'quake' && qsim) {
        layers.push(...quakeLayers(qsim, quakeHour(time, qsim.totalH), time, selHex, usgs, eqTip, (k) => setSelHex(k.c.h), replayUsgs, usgsTip));
      }
      if (showEvents && !(active && mode === 'quake')) {
        const pulse = (time * 0.6) % 1;
        layers.push(
          new ScatterplotLayer<Ev>({
            id: 'ev-rings',
            data: recent,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: 4 + pulse * 14,
            radiusUnits: 'pixels',
            stroked: true,
            filled: false,
            getLineColor: (d) => hexToRgb(EV_TYPE[d.t]?.color ?? '#9d7bff', Math.round(220 * (1 - pulse))),
            lineWidthMinPixels: 1.2,
            updateTriggers: { getRadius: [pulse], getLineColor: [pulse] },
          }),
          new ScatterplotLayer<Ev>({
            id: 'ev-dots',
            data: recent,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: 3.5,
            radiusUnits: 'pixels',
            getFillColor: (d) => hexToRgb(EV_TYPE[d.t]?.color ?? '#9d7bff', 255),
            stroked: true,
            getLineColor: [0, 0, 0, 160],
            lineWidthMinPixels: 0.5,
            pickable: true,
            onHover: (i: PickingInfo<Ev>) => {
              const e = i.object;
              if (!e) return hideTip();
              showTip(<TipBody title={EV_TYPE[e.t]?.name ?? e.t} accent={EV_TYPE[e.t]?.color} rows={[['When', e.dt.slice(0, 16)], ['Where', [e.city, e.st, e.cc].filter(Boolean).join(', ')], ['Alert', e.al || '—']]} foot={e.nm.slice(0, 90)} />);
            },
            onClick: (i: PickingInfo<Ev>) => i.object && setSel({ kind: 'event', e: i.object }),
          }),
        );
      }
      return layers;
    },
    // replayUsgs is recreated per render but only reads current state when clicked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [counties, states, fema, sel, showEvents, recent, showTowers, usTowers, countyTip, active, mode, hsim, qsim, hp, selHex, usgs, hurTip, eqTip, usgsTip],
  );

  const evOption = useMemo(
    () => ({
      grid: { left: 110, right: 30, top: 4, bottom: 4 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${v} events` },
      xAxis: { type: 'value', show: false },
      yAxis: { type: 'category', inverse: true, data: evCounts.map(([t]) => EV_TYPE[t]?.name ?? t), axisLabel: { fontSize: 10.5, color: '#c8d6ee' } },
      series: [{ type: 'bar', barWidth: 10, data: evCounts.map(([t, n]) => ({ value: n, itemStyle: { color: EV_TYPE[t]?.color ?? '#9d7bff', borderRadius: 3, opacity: !evFilter || evFilter === t ? 1 : 0.3 } })), label: { show: true, position: 'right', color: '#fff', fontSize: 10 } }],
    }),
    [evCounts, evFilter],
  );

  const curveOption = useMemo(() => {
    if (!sim) return null;
    const fmtH = (h: number) => (mode === 'hurricane' ? `${h - (hsim?.landfallH ?? 0) >= 0 ? '+' : ''}${Math.round(h - (hsim?.landfallH ?? 0))}h` : `+${Math.round(h)}h`);
    return {
      grid: { left: 36, right: 40, top: 22, bottom: 22 },
      legend: { top: 0, textStyle: { fontSize: 10 }, itemWidth: 10, itemHeight: 6 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => String(v) },
      xAxis: { type: 'value', min: 0, max: sim.totalH, axisLabel: { fontSize: 9.5, formatter: fmtH }, splitLine: { show: false } },
      yAxis: [
        { type: 'value', min: 0, max: 100, axisLabel: { fontSize: 9.5, formatter: '{value}%' } },
        { type: 'value', axisLabel: { fontSize: 9.5 }, splitLine: { show: false } },
      ],
      series: [
        {
          name: mode === 'hurricane' ? 'Towers on air (storm path)' : 'Towers on air (MMI 5+ area)',
          type: 'line',
          data: sim.curve.map((c) => [c.h, c.online]),
          smooth: true,
          showSymbol: false,
          lineStyle: { color: '#4cc9ff', width: 2 },
          areaStyle: { color: 'rgba(76,201,255,.15)' },
          markLine: {
            symbol: 'none',
            silent: true,
            label: { fontSize: 9, color: '#ffd36b', formatter: mode === 'hurricane' ? 'now' : 'now' },
            lineStyle: { color: '#ffd36b', type: 'solid', width: 1 },
            data: active ? [{ xAxis: hour }] : [],
          },
        },
        { name: 'StratoSignal sessions (index)', type: 'line', yAxisIndex: 1, data: sim.curve.map((c) => [c.h, c.surge]), smooth: true, showSymbol: false, lineStyle: { color: '#ffd36b', width: 2, shadowBlur: 10, shadowColor: '#ffd36b' } },
      ],
    };
  }, [sim, mode, hsim, active, hour]);

  if (!fema || !events || !towers) return <Loading label="Loading FEMA NRI + Ambee from the Marketplace snapshot" />;
  const selCounty = sel?.kind === 'county' ? fema[sel.fips] : null;
  const hazards = selCounty
    ? [
        { k: 'Hurricane', v: selCounty.hrcn },
        { k: 'Wildfire', v: selCounty.wfir },
        { k: 'Earthquake', v: selCounty.erqk },
        { k: 'Coastal flood', v: selCounty.cfld },
        { k: 'Tornado', v: selCounty.trnd },
      ].filter((h) => h.v !== null)
    : [];

  const model = mode === 'hurricane' ? mHur : mEq;
  const focusName = focus?.c.county ? `${focus.c.county.c}, ${focus.c.county.s}` : 'tower cell';
  const hourLabel = !sim || !active ? '' : mode === 'hurricane' && hsim ? (hour < hsim.landfallH ? `landfall in ${Math.round(hsim.landfallH - hour)} h` : `landfall +${Math.round(hour - hsim.landfallH)} h`) : `+${hour.toFixed(1)} h after the mainshock`;
  const lf = LANDFALLS.find((l) => l.id === hp.landfall)!;

  return (
    <div className="absolute inset-0">
      <AnimatedDeckMap
        build={build}
        mode="flat"
        initial={INITIAL}
        fly={fly}
        loop={active ? SCENARIO_LOOP : IDLE_LOOP}
        resetKey={runKey}
        onTime={active ? setProgress : undefined}
        onClickEmpty={() => {
          setSel(null);
          setSelHex(null);
        }}
        basemapRes="50m"
      />

      <div className="pointer-events-none absolute bottom-5 left-5 top-28 z-20 flex w-[340px] flex-col gap-3 overflow-y-auto pr-1">
        <div className="pointer-events-auto shrink-0">
          <MarketplaceCallout ids={['fema', 'ambee', 'opencellid']} compact />
        </div>
        <div className="pointer-events-auto grid shrink-0 grid-cols-2 gap-2">
          <Kpi label="Counties scored" value={Object.keys(fema).length} sub={`${totals.veryHigh} rated Very High`} tone="#e646a0" icon={<Users size={11} />} />
          <Kpi label="Expected annual loss" value={totals.eal} format={(v) => `$${fmtCompact(v, 1)}`} sub="all US counties (FEMA)" tone="#ff4d6a" icon={<DollarSign size={11} />} />
          <Kpi label={active ? 'People affected' : 'Live hazard events'} value={active ? now.people : recent.length} format={active ? (v) => fmtCompact(v, 1) : undefined} sub={active ? <span className="flex items-center gap-1">no cell service now <SimBadge /></span> : 'Ambee · since Nov 2025'} tone="#ffd36b" icon={<AlertTriangle size={11} />} />
          <Kpi label="Towers offline" value={now.towers} sub={<span className="flex items-center gap-1">{active ? hourLabel || 'scenario' : 'scenario'} <SimBadge /></span>} tone="#4cc9ff" icon={<RadioTower size={11} />} />
        </div>

        <div className="glass pointer-events-auto shrink-0 rounded-xl p-3">
          <div className="label mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              {mode === 'hurricane' ? <CloudLightning size={12} /> : <Activity size={12} />} Scenario · what if?
            </span>
            <Segmented
              size="xs"
              value={mode}
              onChange={changeMode}
              options={[
                { value: 'hurricane', label: 'Hurricane' },
                { value: 'quake', label: 'Earthquake' },
              ]}
            />
          </div>
          {mode === 'hurricane' ? (
            <HurricaneControls
              hp={hp}
              setHp={changeHp}
              onLocate={() => {
                setFly(fitPath(hp));
                setPreviewing(true);
              }}
            />
          ) : (
            <QuakeControls qp={qp} setQp={changeQp} faultId={faultId} setFaultId={setFaultId} usgs={usgs} usgsErr={usgsErr} onReplay={replayUsgs} />
          )}
          {mode === 'quake' && replayNote && <div className="mt-1.5 rounded-md bg-violet/10 px-2 py-1 text-[10.5px] leading-snug text-violet">{replayNote}</div>}
          <div className="mt-2 flex gap-2">
            <button data-run-scenario onClick={() => run()} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-bad/20 py-2 text-[12px] font-semibold text-bad hover:bg-bad/30">
              <Play size={13} /> {active ? 'Replay' : 'Run scenario'}
            </button>
            {active && (
              <button
                onClick={() => {
                  setActive(false);
                  setProgress(0);
                  setSelHex(null);
                  setPreviewing(false);
                  setFly(flyTo(INITIAL.longitude, INITIAL.latitude, INITIAL.zoom));
                }}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-white/8 px-3 py-2 text-[12px] text-slate-300 hover:bg-white/12"
                title="Back to the national view"
              >
                <RotateCcw size={13} />
              </button>
            )}
          </div>
          {active && !done && <div className="mt-1 text-center text-[10.5px] text-slate-500">The response plan appears when the run finishes.</div>}
          {plan && (planHidden || sel) && (
            <button
              onClick={() => {
                setSel(null);
                setPlanHidden(false);
              }}
              className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-gold/10 py-1.5 text-[11px] font-semibold text-gold hover:bg-gold/20"
            >
              <ClipboardCheck size={12} /> What to do about it
            </button>
          )}
          {sim && curveOption && (
            <>
              <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded-md bg-white/[0.04] py-1">
                  <div className="text-[9px] uppercase tracking-wider text-slate-500">ML expected</div>
                  <div className="mono text-[13px] font-semibold text-white">{fmtCompact(sim.expectedOffline, 1)}</div>
                  <div className="text-[9px] text-slate-500">towers offline</div>
                </div>
                <div className="rounded-md bg-white/[0.04] py-1">
                  <div className="text-[9px] uppercase tracking-wider text-slate-500">{mode === 'hurricane' ? 'In storm path' : 'Felt MMI 5+'}</div>
                  <div className="mono text-[13px] font-semibold text-white">{fmtCompact(sim.towersTotal, 1)}</div>
                  <div className="text-[9px] text-slate-500">towers</div>
                </div>
                <div className="rounded-md bg-white/[0.04] py-1">
                  <div className="text-[9px] uppercase tracking-wider text-slate-500">{mode === 'hurricane' ? 'Peak wind' : 'Rupture'}</div>
                  <div className="mono text-[13px] font-semibold text-white">{mode === 'hurricane' ? `${CATEGORY_MPH[hp.category]} mph` : `${Math.round(10 ** (-3.55 + 0.74 * qp.mag))} km`}</div>
                  <div className="text-[9px] text-slate-500">{mode === 'hurricane' ? `Cat ${hp.category} at ${lf.name}` : `M${qp.mag.toFixed(1)} strike-slip`}</div>
                </div>
              </div>
              <div className="mt-2 h-[150px]">
                <EChart option={curveOption} />
              </div>
              {!active && <div className="text-center text-[10.5px] text-slate-500">Predictions update as you move the sliders — Run to play it out on the map.</div>}
            </>
          )}
          {mode === 'hurricane' && active && hsim && (
            <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-slate-400">
              <Wind size={11} /> Eye now {catOf(hsim.vmax[Math.min(hsim.vmax.length - 1, Math.floor(hour))]) ? `Cat ${catOf(hsim.vmax[Math.min(hsim.vmax.length - 1, Math.floor(hour))])}` : 'below hurricane strength'} · decays inland (Kaplan–DeMaria)
            </div>
          )}
          <div className="mt-2 grid grid-cols-1">
            <Toggle on={showEvents} onChange={setShowEvents} label="Live hazard events (Ambee)" color="#ffd36b" />
            <Toggle on={showTowers} onChange={setShowTowers} label="Cell towers, national view (OpenCelliD)" />
          </div>
          <div className="mt-1.5">
            {active ? (
              <Legend
                items={
                  mode === 'hurricane'
                    ? [
                        { color: '#5aaaff', label: 'Low P(offline)' },
                        { color: '#ffb648', label: 'Likely' },
                        { color: '#ff2850', label: 'Off air' },
                        { color: '#23e5a0', label: 'Restored' },
                      ]
                    : [
                        { color: '#7aff93', label: 'MMI 5' },
                        { color: '#ffff00', label: '6' },
                        { color: '#ff9100', label: '8' },
                        { color: '#ff2850', label: 'Off air' },
                        { color: '#9d7bff', label: 'USGS real' },
                      ]
                }
              />
            ) : (
              <Legend items={[{ color: '#0a1e46', label: 'Low risk' }, { color: '#8c50dc', label: 'High' }, { color: '#ff4d6a', label: 'Very high' }]} />
            )}
          </div>
        </div>

        {model && focus && (
          <div className="glass pointer-events-auto shrink-0 rounded-xl p-2.5">
            <MlPanel
              modelKey={mode === 'hurricane' ? 'hurricane' : 'quake'}
              model={model}
              row={focus.row}
              labels={mode === 'hurricane' ? HURRICANE_LABELS : QUAKE_LABELS}
              title={`P(cell offline) · ${focusName}${selHex ? '' : ' (most exposed)'}`}
              color={focus.p > 0.6 ? '#ff4d6a' : focus.p > 0.3 ? '#ffb648' : '#23e5a0'}
              verifyRows={topRows}
              verifyLabel="Verify top 25 cells in Snowflake"
              baselineLabel="vs a typical cell in training"
            >
              <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[10.5px]">
                <div className="rounded-md bg-white/[0.03] px-2 py-1">
                  <div className="text-slate-500">Towers in cell</div>
                  <div className="mono text-white">{fmtInt(focus.c.n)}</div>
                </div>
                <div className="rounded-md bg-white/[0.03] px-2 py-1">
                  <div className="text-slate-500">This run{'restoreH' in focus ? '' : ` · MMI ${focus.mmi.toFixed(1)}`}</div>
                  <div className="mono text-white">
                    {!focus.offline ? 'stays on air' : 'restoreH' in focus ? `down H+${focus.failH} · back in ${Math.round(focus.restoreH)} h` : focus.failH === 0 ? 'down in mainshock' : `down at +${focus.failH.toFixed(1)} h`}
                  </div>
                </div>
              </div>
            </MlPanel>
          </div>
        )}

        <div className="glass pointer-events-auto shrink-0 rounded-xl p-2.5">
          <RunLog runs={runs} onRestore={restoreRun} onClear={clearRuns} empty="Run a scenario: each run is logged with its settings so you can compare landfalls, angles and magnitudes, and replay any of them." />
        </div>

        <div className="glass pointer-events-auto shrink-0 rounded-xl p-3">
          <div className="label mb-1">Hazard events by type · click to filter</div>
          <div className="h-[150px]">
            <EChart option={evOption} onClick={(p) => setEvFilter(evCounts[p.dataIndex][0] === evFilter ? null : evCounts[p.dataIndex][0])} />
          </div>
        </div>
        <div className="glass pointer-events-auto shrink-0 rounded-xl p-3">
          <div className="label mb-1">Highest-risk counties (FEMA NRI)</div>
          {topCounties.map(([fips, c]) => (
            <button key={fips} onClick={() => setSel({ kind: 'county', fips })} className="flex w-full items-center justify-between rounded-md px-2 py-1 text-[12px] hover:bg-white/5">
              <span className="text-slate-200">
                {c.c}, {c.s}
              </span>
              <span className="mono text-bad">{c.risk}</span>
            </button>
          ))}
        </div>
      </div>

      {plan && !planHidden && !sel && (
        <div className="pointer-events-none absolute right-5 top-28 z-20 w-[340px]">
          <ActionPlan className="pointer-events-auto" headline={plan.headline} items={plan.items} runKey={runKey} onClose={() => setPlanHidden(true)} />
        </div>
      )}

      <DetailPanel
        open={!!selCounty}
        onClose={() => setSel(null)}
        tone={selCounty && (selCounty.risk ?? 0) > 80 ? 'bad' : 'violet'}
        title={selCounty ? `${selCounty.c}, ${selCounty.s}` : ''}
        subtitle={sel?.kind === 'county' ? `FIPS ${sel.fips} · FEMA National Risk Index` : ''}
        badge={selCounty && <Pill tone={(selCounty.risk ?? 0) > 80 ? 'bad' : (selCounty.risk ?? 0) > 50 ? 'warn' : 'ok'}>{selCounty.rt} risk · {selCounty.risk}</Pill>}
      >
        {selCounty && (
          <>
            <MetricGrid
              items={[
                { label: 'Population', value: fmtInt(selCounty.pop) },
                { label: 'Building value', value: `$${fmtCompact(selCounty.bv)}` },
                { label: 'Expected annual loss', value: `$${fmtCompact(selCounty.eal)}`, tone: 'bad' },
                { label: 'Community resilience', value: selCounty.resl ?? '—' },
              ]}
            />
            <Section title="Hazard risk scores">
              <div className="h-[150px]">
                <EChart
                  option={{
                    grid: { left: 90, right: 30, top: 4, bottom: 4 },
                    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${v} / 100` },
                    xAxis: { type: 'value', max: 100, show: false },
                    yAxis: { type: 'category', inverse: true, data: hazards.map((h) => h.k), axisLabel: { color: '#c8d6ee', fontSize: 11 } },
                    series: [{ type: 'bar', barWidth: 11, data: hazards.map((h) => ({ value: h.v, itemStyle: { color: `rgb(${riskColor(h.v).slice(0, 3).join(',')})`, borderRadius: 3 } })), label: { show: true, position: 'right', color: '#fff', fontSize: 10.5 } }],
                  }}
                />
              </div>
            </Section>
            <KV rows={[['Social vulnerability', String(selCounty.sovi ?? '—')], ['Risk rating', selCounty.rt]]} />
            <Callout tone="info" icon={<Activity size={13} />} title="These scores are model features">
              FEMA hurricane, coastal-flood and earthquake risk and community resilience for every county feed the Snowflake ML outage models in the scenario panel, joined to OpenCelliD tower density per H3 cell.
            </Callout>
            <Callout tone="gold" icon={<Satellite size={13} />} title="Continuity when terrestrial fails">
              For utilities, first responders and county emergency managers here, StratoSignal push-to-talk talkgroups, satphones and Stratus terminals keep command-and-control alive when towers lose power or backhaul — no ground infrastructure required in the disaster zone.
            </Callout>
          </>
        )}
      </DetailPanel>

      <DetailPanel
        open={sel?.kind === 'event'}
        onClose={() => setSel(null)}
        tone="warn"
        title={sel?.kind === 'event' ? EV_TYPE[sel.e.t]?.name ?? sel.e.t : ''}
        subtitle={sel?.kind === 'event' ? `${sel.e.dt.slice(0, 16)} · ${fmtLatLon(sel.e.lat, sel.e.lon)}` : ''}
        badge={sel?.kind === 'event' && <Pill tone={sel.e.al === 'Red' ? 'bad' : sel.e.al === 'Orange' ? 'warn' : 'info'}>Alert: {sel.e.al || 'n/a'}</Pill>}
      >
        {sel?.kind === 'event' && (
          <>
            <p className="text-[12.5px] leading-relaxed text-slate-300">{sel.e.nm}</p>
            <KV
              rows={[
                ['Location', [sel.e.city, sel.e.st, sel.e.cc].filter(Boolean).join(', ') || '—'],
                ['Source feed', sel.e.src],
                ['Provider', 'Ambee via Snowflake Marketplace'],
              ]}
            />
            <Callout tone="info" icon={<Satellite size={13} />} title="Operational use">
              Join live hazard events to subscriber locations, IoT fleets and partner devices in Snowflake to pre-position satellite capacity and notify customers before the network on the ground goes dark.
            </Callout>
          </>
        )}
      </DetailPanel>
    </div>
  );
}
