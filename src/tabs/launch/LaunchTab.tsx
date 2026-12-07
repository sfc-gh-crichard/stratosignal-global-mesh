import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import * as topo from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import { Rocket, Play, Pause, RotateCcw, Video, Gauge, Battery, Flag, Satellite, CloudSun, AlertOctagon, CheckCircle2, CalendarClock, ShieldAlert, Ban } from 'lucide-react';
import { LaunchScene, type SceneWx } from './LaunchScene';
import { EVENTS, PROFILE, buildProfile, sampleOf, stageAt, trackAt, LAUNCHES_BY_YEAR, type MissionEvent } from './profile';
import { SITES, siteById, launchRow, LAUNCH_LABELS, HOLD_REASON, type Site, type Weather } from './sites';
import { DetailPanel, Pill, MetricGrid, Callout, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Kpi, Slider, PresetPicker } from '@/ui/kit';
import { SimBadge } from '@/ui/Sources';
import { EChart } from '@/ui/EChart';
import { MlPanel } from '@/ui/MlPanel';
import { WeatherBox, type WeatherDay } from '@/ui/WeatherBox';
import { RunLog, useRunLog } from '@/ui/RunLog';
import { ActionPlan, type PlanItem } from '@/ui/ActionPlan';
import { loadJson } from '@/lib/data';
import { useModel } from '@/ml/models';
import { drivers, predict } from '@/ml/gbdt';
import { clamp, rng } from '@/lib/rand';

const T0 = -10;
const TEND = 600;
/** Final weather Go/No-Go poll: the countdown stops here while the scrub model is consulted. */
const POLL = -6;

const fmtT = (t: number) => {
  const s = Math.abs(Math.round(t));
  return `T${t < 0 ? '−' : '+'}${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

function fromForecast(d: WeatherDay): Weather {
  return {
    tempF: Math.round(clamp(d.tempF, -10, 115)),
    humidity: Math.round(clamp(d.humidity, 5, 100)),
    windMph: Math.round(clamp(d.windMph, 0, 60)),
    gustMph: Math.round(clamp(Math.max(d.gustMph, d.windMph), 0, 80)),
    upperKt: Math.round(clamp(d.upperKt, 0, 200) / 5) * 5,
    precipPct: Math.round(clamp(d.precipPct, 0, 100) / 5) * 5,
    cloudLowPct: Math.round(clamp(d.cloudLowPct, 0, 100) / 5) * 5,
  };
}

type Decision = { kind: 'none' } | { kind: 'go'; p: number } | { kind: 'hold'; p: number; reason: string; feature: string } | { kind: 'override'; p: number } | { kind: 'scrub'; p: number };

interface RunState {
  siteId: Site['id'];
  wx: Weather;
  day: string | null;
}

function MiniTrack({ t, site }: { t: number; site: Site }) {
  const [land, setLand] = useState<string>('');
  const W = 300;
  const H = 170;
  // Window framed on the pad and the end of the ascent track, longitudes unwrapped around the pad.
  const frame = useMemo(() => {
    const end = trackAt(TEND, site);
    const unwrap = (lon: number) => (lon - site.lon > 180 ? lon - 360 : lon - site.lon < -180 ? lon + 360 : lon);
    const lons = [site.lon, unwrap(end[0])];
    const lats = [site.lat, end[1]];
    const cx = (Math.min(...lons) + Math.max(...lons)) / 2;
    const cy = (Math.min(...lats) + Math.max(...lats)) / 2;
    const spanY = Math.max(36, Math.abs(lats[0] - lats[1]) + 18);
    const spanX = Math.max(spanY * (W / H), Math.abs(lons[0] - lons[1]) + 24);
    return { lon0: cx - spanX / 2, lon1: cx + spanX / 2, lat0: cy - spanY / 2, lat1: cy + spanY / 2, unwrap };
  }, [site]);
  const px = useCallback(
    (lon: number, lat: number): [number, number] => {
      const L = frame.unwrap(lon);
      return [((L - frame.lon0) / (frame.lon1 - frame.lon0)) * W, ((frame.lat1 - lat) / (frame.lat1 - frame.lat0)) * H];
    },
    [frame],
  );
  useEffect(() => {
    loadJson<Topology>('/data/geo/land-110m.json').then((tp) => {
      const fc = topo.feature(tp, tp.objects.land as GeometryCollection) as unknown as FeatureCollection<Polygon | MultiPolygon>;
      let d = '';
      for (const f of fc.features) {
        const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
        for (const poly of polys)
          for (const ring of poly) {
            const pts = ring.map(([lo, la]) => px(lo, la));
            if (!pts.some(([x, y]) => x > -50 && x < W + 50 && y > -50 && y < H + 50)) continue;
            // Skip rings torn across the unwrap seam.
            if (pts.some((p, i) => i > 0 && Math.abs(p[0] - pts[i - 1][0]) > W)) continue;
            d += 'M' + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L') + 'Z';
          }
      }
      setLand(d);
    });
  }, [px]);
  const step = Math.floor(Math.max(0, t) / 5);
  const track = useMemo(() => {
    const pts: string[] = [];
    for (let k = 0; k <= step * 5; k += 5) pts.push(px(...trackAt(k, site)).map((v) => v.toFixed(1)).join(','));
    return pts.join(' ');
  }, [step, px, site]);
  const head = px(...trackAt(Math.max(0, t), site));
  const pad = px(site.lon, site.lat);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full">
      <defs>
        <pattern id="g" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0V20" fill="none" stroke="rgba(76,201,255,0.08)" />
        </pattern>
      </defs>
      <rect width={W} height={H} fill="url(#g)" />
      <path d={land} fill="#14223e" stroke="rgba(76,170,255,0.35)" strokeWidth={0.6} />
      <polyline points={track} fill="none" stroke="#ffd36b" strokeWidth={1.8} style={{ filter: 'drop-shadow(0 0 4px #ffd36b)' }} />
      <circle cx={pad[0]} cy={pad[1]} r={3} fill="#23e5a0" />
      <text x={pad[0] + 5} y={pad[1] - 4} fontSize={8} fill="#9fe9c9">
        {site.name}
      </text>
      {t > 0 && <circle cx={head[0]} cy={head[1]} r={3.5} fill="#fff" style={{ filter: 'drop-shadow(0 0 6px #ffd36b)' }} />}
    </svg>
  );
}

export default function LaunchTab() {
  const tRef = useRef(T0);
  const [t, setT] = useState(T0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [follow, setFollow] = useState(true);
  const [ev, setEv] = useState<MissionEvent | null>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const model = useModel('launch');
  const [siteId, setSiteId] = useState<Site['id']>('mahia');
  const site = siteById(siteId);
  const [wx, setWx] = useState<Weather>(site.clim);
  const [days, setDays] = useState<WeatherDay[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>({ kind: 'none' });
  const { runs, add: addRun, clear: clearRuns } = useRunLog<RunState>('launch');

  const forecast = days?.find((d) => d.date === day) ?? null;
  const marker = forecast ? fromForecast(forecast) : null;
  const row = useMemo(() => launchRow(site, wx), [site, wx]);
  const pScrub = model ? predict(model, row) : 0;

  // Scene reads weather through a ref: slider drags never re-render the canvas.
  const wxRef = useRef<SceneWx>({ windMph: wx.windMph, gustMph: wx.gustMph, precipPct: wx.precipPct, cloudLowPct: wx.cloudLowPct });
  wxRef.current = { windMph: wx.windMph, gustMph: wx.gustMph, precipPct: wx.precipPct, cloudLowPct: wx.cloudLowPct };

  const pollRef = useRef<() => void>(() => undefined);
  const decidedRef = useRef(false);
  decidedRef.current = decision.kind !== 'none';

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (running) {
        const rate = tRef.current < 0 ? 1 : speedRef.current;
        const next = Math.min(TEND, tRef.current + dt * rate);
        if (tRef.current < POLL && next >= POLL && !decidedRef.current) {
          tRef.current = POLL;
          setT(POLL);
          setRunning(false);
          setTimeout(() => pollRef.current(), 0);
        } else {
          tRef.current = next;
          if (tRef.current >= TEND) setRunning(false);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const ui = setInterval(() => setT(tRef.current), 100);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(ui);
    };
  }, [running]);

  const seek = (v: number) => {
    tRef.current = v;
    setT(v);
  };

  const facts = (p: number): [string, string][] => [
    ['P(scrub)', `${Math.round(p * 100)}%`],
    ['wind', `${wx.windMph}/${wx.gustMph}mph`],
    ['jet', `${wx.upperKt}kt`],
    ['rain', `${wx.precipPct}%`],
    ['cloud', `${wx.cloudLowPct}%`],
    ['temp', `${wx.tempF}°F`],
  ];
  const runTitle = `${site.short} · ${forecast ? `${forecast.label} ${forecast.date.slice(5)}` : 'custom weather'}`;

  // The Go/No-Go poll. The draw is seeded from the settings: the same conditions always replay the same way.
  pollRef.current = () => {
    if (!model) return;
    const p = predict(model, row);
    const u = rng(`${siteId}|${JSON.stringify(row)}`)();
    if (u < p) {
      const top = drivers(model, row).find((d) => d.feature !== 'SITE_IDX' && d.delta > 0) ?? drivers(model, row)[0];
      setDecision({ kind: 'hold', p, reason: HOLD_REASON[top.feature], feature: top.feature });
      addRun({ title: runTitle, outcome: 'HOLD', tone: 'warn', facts: facts(p), state: { siteId, wx, day } });
    } else {
      setDecision({ kind: 'go', p });
      addRun({ title: runTitle, outcome: 'GO', tone: 'ok', facts: facts(p), state: { siteId, wx, day } });
      setRunning(true);
    }
  };

  const resetCountdown = () => {
    setRunning(false);
    seek(T0);
    setDecision({ kind: 'none' });
  };

  const changeWx = (patch: Partial<Weather>) => {
    setWx((w) => ({ ...w, ...patch }));
    if (tRef.current <= POLL) setDecision({ kind: 'none' });
  };

  const pickDay = (d: WeatherDay) => {
    setDay(d.date);
    setWx(fromForecast(d));
    if (tRef.current <= POLL) setDecision({ kind: 'none' });
  };

  const pickSite = (id: Site['id']) => {
    if (id === siteId) return;
    const s = siteById(id);
    setSiteId(id);
    setWx(s.clim);
    setDays(null);
    setDay(null);
    resetCountdown();
  };

  const nextDay = days && day ? days[days.findIndex((d) => d.date === day) + 1] : undefined;

  const recycle = (to: WeatherDay | undefined = nextDay) => {
    if (!to) return;
    pickDay(to);
    seek(T0);
    setDecision({ kind: 'none' });
    setRunning(true);
  };

  const restore = (s: RunState) => {
    const target = siteById(s.siteId);
    if (target.id !== siteId) {
      setSiteId(target.id);
      setDays(null);
    }
    setWx(s.wx);
    setDay(s.day);
    resetCountdown();
  };

  const profile = useMemo(() => buildProfile({ upperKt: wx.upperKt, tempF: wx.tempF }), [wx.upperKt, wx.tempF]);
  const s = sampleOf(profile, Math.max(0, t));
  const current = [...EVENTS].reverse().find((e) => e.t <= t);
  const bucket = Math.floor(Math.max(0, t) / 3);
  const maxQ = useMemo(() => Math.max(...profile.map((p) => p.q)), [profile]);
  const calmMaxQ = useMemo(() => Math.max(...PROFILE.map((p) => p.q)), []);

  const charts = useMemo(() => {
    const upto = profile.filter((p) => p.t <= Math.max(0, t));
    const xs = upto.map((p) => p.t);
    const base = (unit: string) => ({
      grid: { left: 42, right: 14, top: 26, bottom: 20 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${v} ${unit}` },
      xAxis: { type: 'value', min: 0, max: TEND, axisLabel: { fontSize: 9.5, formatter: (v: number) => `T+${Math.round(v / 60)}m` }, splitLine: { show: false } },
    });
    const line = (name: string, data: number[], color: string, yAxisIndex = 0) => ({
      name,
      type: 'line',
      yAxisIndex,
      data: data.map((v, i) => [xs[i], v]),
      showSymbol: false,
      smooth: true,
      lineStyle: { color, width: 2, shadowBlur: 8, shadowColor: color },
      areaStyle: yAxisIndex === 0 ? { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${color}55` }, { offset: 1, color: `${color}00` }] } } : undefined,
    });
    const calm = (name: string, key: 'q' | 'batt') => ({
      name,
      type: 'line',
      data: PROFILE.map((p) => [p.t, p[key]]),
      showSymbol: false,
      smooth: true,
      silent: true,
      lineStyle: { color: 'rgba(255,255,255,0.28)', width: 1, type: 'dashed' },
    });
    const evMarks = (ids: string[]) => ({ symbol: 'none', silent: true, label: { fontSize: 9, color: '#9fb4d8', formatter: '{b}' }, lineStyle: { color: 'rgba(255,255,255,0.18)', type: 'dashed' }, data: EVENTS.filter((e) => ids.includes(e.id)).map((e) => ({ xAxis: e.t, name: e.label })) });
    return {
      altvel: {
        ...base(''),
        legend: { top: 0, textStyle: { fontSize: 10 }, itemWidth: 10, itemHeight: 6 },
        tooltip: { trigger: 'axis' },
        yAxis: [
          { type: 'value', name: 'km', nameTextStyle: { fontSize: 9 }, max: 250, axisLabel: { fontSize: 9.5 } },
          { type: 'value', name: 'm/s', nameTextStyle: { fontSize: 9 }, max: 8000, axisLabel: { fontSize: 9.5 }, splitLine: { show: false } },
        ],
        series: [{ ...line('Altitude (km)', upto.map((p) => p.alt), '#4cc9ff'), markLine: evMarks(['meco', 'seco']) }, line('Velocity (m/s)', upto.map((p) => p.vel), '#ffd36b', 1)],
      },
      acc: { ...base('g'), title: { text: 'Acceleration (g)', textStyle: { fontSize: 10.5, color: '#9fb4d8', fontWeight: 500 } }, yAxis: { type: 'value', max: 8, axisLabel: { fontSize: 9.5 } }, series: [{ ...line('Acceleration', upto.map((p) => p.acc), '#9d7bff'), markLine: evMarks(['meco']) }] },
      q: {
        ...base('kPa'),
        title: { text: 'Dynamic pressure (kPa) · dashed = calm day', textStyle: { fontSize: 10.5, color: '#9fb4d8', fontWeight: 500 } },
        yAxis: { type: 'value', axisLabel: { fontSize: 9.5 } },
        series: [calm('Calm day', 'q'), { ...line('Dynamic pressure', upto.map((p) => p.q), '#ff4d6a'), markLine: evMarks(['maxq']) }],
      },
      batt: {
        ...base('%'),
        title: { text: 'Stage 2 pump battery (%) · dashed = calm day', textStyle: { fontSize: 10.5, color: '#9fb4d8', fontWeight: 500 } },
        yAxis: { type: 'value', min: 0, max: 100, axisLabel: { fontSize: 9.5 } },
        series: [calm('Calm day', 'batt'), { ...line('Battery', upto.map((p) => p.batt), '#23e5a0'), markLine: evMarks(['swap']) }],
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucket, profile]);

  const historyOption = useMemo(
    () => ({
      grid: { left: 30, right: 6, top: 10, bottom: 20 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: { name: string; value: number; seriesName: string }[]) => `<b>${ps[0].name}</b><br/>${ps.map((p) => `${p.seriesName}: ${p.value}`).join('<br/>')}` },
      xAxis: { type: 'category', data: LAUNCHES_BY_YEAR.map((x) => String(x.y).slice(2)), axisLabel: { fontSize: 9.5, formatter: (v: string) => `'${v}` } },
      yAxis: { type: 'value', axisLabel: { fontSize: 9.5 }, splitNumber: 3 },
      series: [
        { name: 'Successful', type: 'bar', stack: 'a', data: LAUNCHES_BY_YEAR.map((x) => x.n - x.fail), itemStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: '#8fe3ff' }, { offset: 1, color: '#1167e8' }] }, borderRadius: [3, 3, 0, 0] } },
        { name: 'Anomaly', type: 'bar', stack: 'a', data: LAUNCHES_BY_YEAR.map((x) => x.fail), itemStyle: { color: '#ff4d6a' } },
      ],
    }),
    [],
  );

  const riskTone = pScrub >= 0.5 ? '#ff4d6a' : pScrub >= 0.25 ? '#ffb648' : '#23e5a0';
  const held = decision.kind === 'hold';

  // Every forecast day scored with the same model: the basis for "which day should we fly instead?".
  const dayRisk = useMemo(() => (model && days ? days.map((d) => ({ d, p: predict(model, launchRow(site, fromForecast(d))) })) : []), [model, days, site]);
  const plan = useMemo(() => {
    if (!model || decision.kind === 'none') return null;
    const pct = (p: number) => `${Math.round(p * 100)}%`;
    const when = (d: WeatherDay) => `${d.label} ${d.date.slice(5).replace('-', '/')}`;
    const others = dayRisk.filter((x) => x.d.date !== day).sort((a, b) => a.p - b.p);
    const best = others[0];
    const calm = dayRisk.filter((x) => x.p < 0.25).length;
    const top = drivers(model, row).find((d) => d.feature !== 'SITE_IDX' && d.delta > 0);
    const unit = (f: string) => (f.endsWith('_F') ? '°F' : f.endsWith('_PCT') ? '%' : f.endsWith('_MPH') ? ' mph' : f.endsWith('_KT') ? ' kt' : '');
    const watch: PlanItem | null = top
      ? {
          who: 'Launch ops',
          title: `Watch ${LAUNCH_LABELS[top.feature].toLowerCase()}: ${row[top.feature as keyof typeof row]}${unit(top.feature)} drives the risk`,
          detail: `It adds ${Math.round(top.delta * 100)} points to the scrub risk versus a typical day in training. Check it first in each forecast update, and drag its slider to find the level at which the poll comes back Go.`,
        }
      : null;
    const backup = (lead: string): PlanItem | null =>
      best
        ? {
            who: 'Launch ops',
            title: `${lead} ${when(best.d)}: ${pct(best.p)} scrub risk`,
            detail: `Lowest of the other ${others.length} forecast days for ${site.short}, each scored with the same Snowflake ML model. ${calm} of ${dayRisk.length} days are under 25%.`,
            action: decision.kind === 'hold' || decision.kind === 'scrub' ? { label: `Recycle to ${best.d.label}`, onClick: () => recycle(best.d) } : undefined,
          }
        : null;
    if (decision.kind === 'hold' || decision.kind === 'scrub') {
      const better = best && best.p < decision.p - 0.02;
      const items = [
        better
          ? backup('Recycle to')
          : { who: 'Launch ops', title: dayRisk.length ? 'No better day in this forecast' : 'Pick a forecast day to compare', detail: dayRisk.length ? `Every other day in the next week scores at or above ${pct(decision.p)}. Hold for the next forecast update, or compare another launch site.` : 'The 7-day forecast scores every day with the same model so you can pick the lowest-risk window.' },
        watch,
      ].filter(Boolean) as PlanItem[];
      return { headline: `No-Go at ${pct(decision.p)} scrub risk${forecast ? ` on ${when(forecast)}` : ''}`, items };
    }
    const items = [
      decision.kind === 'override' ? { who: 'Launch ops', title: `Log the weather waiver at ${pct(decision.p)} risk`, detail: 'Record who accepted the risk and why; the run log keeps the exact conditions of this poll.' } : null,
      backup('Backup day:'),
      watch,
    ].filter(Boolean) as PlanItem[];
    return { headline: decision.kind === 'override' ? `Go by override at ${pct(decision.p)} scrub risk` : `Go at ${pct(decision.p)} scrub risk`, items };
    // recycle reads current state when clicked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, decision, dayRisk, day, row, site, forecast]);

  return (
    <div className="absolute inset-0">
      <Canvas dpr={[1, 1.75]} gl={{ antialias: true, logarithmicDepthBuffer: true }} camera={{ position: [30, 10, 30], fov: 40, near: 0.1, far: 2e7 }}>
        <Suspense fallback={null}>
          <LaunchScene tRef={tRef} follow={follow} wxRef={wxRef} site={site} />
        </Suspense>
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={0.85} intensity={1.3} radius={0.8} />
          <Vignette offset={0.25} darkness={0.75} />
        </EffectComposer>
      </Canvas>

      {/* Mission card + conditions + ML (scrolls) */}
      <div className="pointer-events-none absolute bottom-[92px] left-5 top-28 z-20 flex w-[340px] flex-col gap-3 overflow-y-auto pb-2 pr-1">
        <div className="glass pointer-events-auto shrink-0 rounded-xl p-3.5">
          <div className="flex items-center justify-between">
            <div className="label flex items-center gap-1.5">
              <Rocket size={11} /> Mission profile
            </div>
            <SimBadge />
          </div>
          <div className="mono mt-1.5 text-[34px] font-semibold leading-none text-white text-glow">{fmtT(t)}</div>
          <div className="mt-1 flex items-center gap-2 text-[12px]">
            <Pill tone={held ? 'bad' : t < 0 ? 'warn' : t < 540 ? 'info' : 'ok'} pulse={running || held}>
              {held ? 'Hold' : stageAt(t)}
            </Pill>
            <span className="truncate text-slate-300">{held ? 'Weather hold at final poll' : t >= POLL && t < 0 && decision.kind !== 'none' ? 'Go for launch' : current?.label ?? 'Awaiting terminal count'}</span>
          </div>

          {held && (
            <div className="mt-2 rounded-lg border border-bad/40 bg-bad/10 p-2.5">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-bad">
                <AlertOctagon size={13} /> HOLD · {decision.reason}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-300">
                Snowflake ML puts the scrub risk at <b className="text-white">{Math.round(decision.p * 100)}%</b> — the Go/No-Go poll came back No-Go on {LAUNCH_LABELS[decision.feature].toLowerCase()}.
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                <button onClick={() => recycle()} disabled={!nextDay} className="flex items-center justify-center gap-1 rounded-md bg-iri-500/20 py-1.5 text-[10.5px] font-semibold text-iri-100 hover:bg-iri-500/30 disabled:opacity-40" title={nextDay ? `Recycle to ${nextDay.label} ${nextDay.date}` : 'Pick a forecast day first'}>
                  <CalendarClock size={11} /> Next day
                </button>
                <button
                  onClick={() => {
                    setDecision({ kind: 'override', p: decision.p });
                    addRun({ title: runTitle, outcome: 'GO (override)', tone: 'gold', facts: facts(decision.p), state: { siteId, wx, day } });
                    setRunning(true);
                  }}
                  className="flex items-center justify-center gap-1 rounded-md bg-gold/15 py-1.5 text-[10.5px] font-semibold text-gold hover:bg-gold/25"
                >
                  <ShieldAlert size={11} /> Override
                </button>
                <button
                  onClick={() => {
                    setDecision({ kind: 'scrub', p: decision.p });
                    addRun({ title: runTitle, outcome: 'SCRUB', tone: 'bad', facts: facts(decision.p), state: { siteId, wx, day } });
                    seek(T0);
                  }}
                  className="flex items-center justify-center gap-1 rounded-md bg-white/8 py-1.5 text-[10.5px] font-semibold text-slate-300 hover:bg-white/12"
                >
                  <Ban size={11} /> Scrub
                </button>
              </div>
            </div>
          )}
          {decision.kind === 'go' && t < 30 && (
            <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-ok/30 bg-ok/10 px-2.5 py-1.5 text-[11.5px] text-ok">
              <CheckCircle2 size={13} /> Weather is GO · P(scrub) {Math.round(decision.p * 100)}%
            </div>
          )}
          {decision.kind === 'scrub' && (
            <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11.5px] text-slate-300">
              <Ban size={13} /> Scrubbed for weather — change the day or conditions to try again.
            </div>
          )}

          <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
            {[
              ['ALT', `${s.alt.toFixed(1)}`, 'km'],
              ['VEL', `${(s.vel / 1000).toFixed(2)}`, 'km/s'],
              ['DOWNRANGE', `${Math.round(s.down)}`, 'km'],
            ].map(([k, v, u]) => (
              <div key={k} className="rounded-lg bg-white/[0.04] py-1.5">
                <div className="text-[9.5px] tracking-widest text-slate-500">{k}</div>
                <div className="mono text-[16px] font-semibold text-iri-200">{v}</div>
                <div className="text-[9.5px] text-slate-500">{u}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-1.5">
            <button
              onClick={() => {
                if (t >= TEND || decision.kind === 'scrub') resetCountdown();
                if (held) return;
                setRunning((r) => !r);
              }}
              disabled={held}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-iri-500/25 py-2 text-[12px] font-semibold text-iri-100 hover:bg-iri-500/35 disabled:opacity-40"
            >
              {running ? <Pause size={13} /> : <Play size={13} />} {running ? 'Hold' : t <= T0 || decision.kind === 'scrub' ? 'Start countdown' : 'Resume'}
            </button>
            <button onClick={resetCountdown} className="rounded-lg bg-white/8 px-3 text-slate-300 hover:bg-white/12" title="Reset to T-10">
              <RotateCcw size={13} />
            </button>
            <button onClick={() => setFollow((f) => !f)} title="Chase camera" className={`rounded-lg px-3 ${follow ? 'bg-iri-500/20 text-iri-200' : 'bg-white/8 text-slate-400'}`}>
              <Video size={13} />
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[10.5px] text-slate-500">Playback</span>
            <Segmented
              size="xs"
              value={String(speed)}
              onChange={(v) => setSpeed(Number(v))}
              options={[
                { value: '1', label: '1×' },
                { value: '4', label: '4×' },
                { value: '12', label: '12×' },
                { value: '30', label: '30×' },
              ]}
            />
          </div>
          <KV
            rows={[
              ['Vehicle', 'Ember-class (2 stages + kick)'],
              ['Site', site.where],
              ['Target', site.target],
            ]}
          />
        </div>

        {plan && (
          <div className="pointer-events-auto shrink-0">
            <ActionPlan headline={plan.headline} items={plan.items} runKey={`${decision.kind}|${day}`} />
          </div>
        )}

        <div className="glass pointer-events-auto shrink-0 rounded-xl p-3">
          <div className="label mb-1.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <CloudSun size={11} /> Launch site & weather
            </span>
            {site.whatIf && <span className="rounded bg-gold/15 px-1.5 py-[1px] text-[9px] font-bold tracking-wider text-gold">WHAT-IF SITE</span>}
          </div>
          <PresetPicker
            value={siteId}
            onChange={pickSite}
            cols={5}
            options={SITES.map((x) => ({ value: x.id, label: x.short, sub: x.whatIf ? 'what-if' : 'Ember', title: `${x.name} — ${x.where}` }))}
          />
          <p className="mt-1.5 text-[10.5px] leading-snug text-slate-400">{site.note}</p>
          <div className="mt-2">
            <WeatherBox
              lat={site.lat}
              lon={site.lon}
              place={site.short}
              selected={day}
              onPick={pickDay}
              onLoad={(d) => {
                setDays(d);
                if (!day && d[0]) pickDay(d[0]);
              }}
            />
          </div>
          <div className="mt-1.5 flex items-center gap-3 text-[9.5px] text-slate-500">
            <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-iri-400" /> from forecast</span>
            <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-gold" /> adjusted</span>
            <span>tick = forecast value</span>
          </div>
          <div className="grid grid-cols-2 gap-x-3">
            <Slider label="Temperature" unit="°F" value={wx.tempF} min={-10} max={115} onChange={(v) => changeWx({ tempF: v })} marker={marker?.tempF} color="#ffb648" />
            <Slider label="Humidity" unit="%" value={wx.humidity} min={5} max={100} onChange={(v) => changeWx({ humidity: v })} marker={marker?.humidity} color="#8fe3ff" />
            <Slider label="Wind" unit="mph" value={wx.windMph} min={0} max={60} onChange={(v) => changeWx({ windMph: v, gustMph: Math.max(wx.gustMph, v) })} marker={marker?.windMph} />
            <Slider label="Gusts" unit="mph" value={wx.gustMph} min={0} max={80} onChange={(v) => changeWx({ gustMph: Math.max(v, wx.windMph) })} marker={marker?.gustMph} />
            <Slider label="Jet stream" unit="kt" value={wx.upperKt} min={0} max={200} step={5} onChange={(v) => changeWx({ upperKt: v })} marker={marker?.upperKt} color="#9d7bff" hint="250 hPa (~10 km) jet-level wind: shear loads at Max-Q" />
            <Slider label="Rain/storm" unit="%" value={wx.precipPct} min={0} max={100} step={5} onChange={(v) => changeWx({ precipPct: v })} marker={marker?.precipPct} color="#1fa2ff" />
            <Slider label="Low cloud" unit="%" value={wx.cloudLowPct} min={0} max={100} step={5} onChange={(v) => changeWx({ cloudLowPct: v })} marker={marker?.cloudLowPct} color="#c8d6ee" />
            <div className="flex items-end pb-1">
              <button
                onClick={() => (forecast ? pickDay(forecast) : setWx(site.clim))}
                className="w-full rounded-md bg-white/[0.06] py-1 text-[10.5px] text-slate-300 hover:bg-white/[0.1]"
                title={forecast ? 'Reset sliders to the picked forecast day' : 'Reset sliders to typical weather for this site'}
              >
                Reset to {forecast ? 'forecast' : 'typical'}
              </button>
            </div>
          </div>
        </div>

        {model && (
          <div className="glass pointer-events-auto shrink-0 rounded-xl p-2.5">
            <MlPanel modelKey="launch" model={model} row={row} labels={LAUNCH_LABELS} title="Weather scrub risk at T-0" color={riskTone}>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[10.5px]">
                <div className="rounded-md bg-white/[0.03] px-2 py-1">
                  <div className="text-slate-500">Max-Q load</div>
                  <div className="mono text-white">
                    {maxQ.toFixed(1)} kPa <span style={{ color: maxQ > calmMaxQ * 1.05 ? '#ff8a9c' : '#7cf0c4' }}>{maxQ > calmMaxQ ? '+' : ''}{(((maxQ - calmMaxQ) / calmMaxQ) * 100).toFixed(0)}%</span>
                  </div>
                </div>
                <div className="rounded-md bg-white/[0.03] px-2 py-1">
                  <div className="text-slate-500">Battery at SECO</div>
                  <div className="mono text-white">{sampleOf(profile, 530).batt}%</div>
                </div>
              </div>
            </MlPanel>
          </div>
        )}

        <div className="glass pointer-events-auto shrink-0 rounded-xl p-2.5">
          <RunLog runs={runs} onRestore={restore} onClear={clearRuns} empty="Start a countdown: every Go/No-Go poll is logged here with its conditions." />
        </div>

        <div className="glass pointer-events-auto shrink-0 rounded-xl p-2.5">
          <div className="label mb-1 px-1">Ground track</div>
          <div className="h-[150px]">
            <MiniTrack t={t} site={site} />
          </div>
        </div>

        <div className="glass pointer-events-auto shrink-0 rounded-xl p-3">
          <div className="label mb-1 flex items-center justify-between">
            <span>Ember launch record (public)</span>
            <span className="text-[10px] normal-case tracking-normal text-slate-500">incl. HASTE</span>
          </div>
          <div className="mb-1 grid grid-cols-3 gap-1.5">
            <Kpi label="Flights" value={99} tone="#4cc9ff" />
            <Kpi label="Successes" value={95} tone="#23e5a0" />
            <Kpi label="2026 YTD" value={20} tone="#ffd36b" />
          </div>
          <div className="h-[110px]">
            <EChart option={historyOption} />
          </div>
        </div>
      </div>

      {/* Telemetry stack */}
      <div className="pointer-events-none absolute bottom-[92px] right-5 top-28 z-20 flex w-[380px] flex-col gap-2">
        <div className="glass pointer-events-auto flex-[1.3] rounded-xl p-2">
          <EChart option={charts.altvel} />
        </div>
        <div className="glass pointer-events-auto flex-1 rounded-xl p-2">
          <EChart option={charts.acc} />
        </div>
        <div className="glass pointer-events-auto flex-1 rounded-xl p-2">
          <EChart option={charts.q} />
        </div>
        <div className="glass pointer-events-auto flex-1 rounded-xl p-2">
          <EChart option={charts.batt} />
        </div>
      </div>

      {/* Event timeline */}
      <div className="absolute inset-x-5 bottom-5 z-30">
        <div className="glass rounded-xl px-4 pb-2.5 pt-3">
          <div className="relative h-8">
            <div className="absolute inset-x-0 top-3.5 h-[3px] rounded-full bg-white/10" />
            <div className="absolute left-0 top-3.5 h-[3px] rounded-full bg-gradient-to-r from-iri-500 to-gold" style={{ width: `${((t - T0) / (TEND - T0)) * 100}%` }} />
            <input
              type="range"
              min={T0}
              max={TEND}
              step={1}
              value={t}
              onChange={(e) => {
                const v = Number(e.target.value);
                // Scrubbing past the poll before it has run would skip the weather decision.
                seek(decision.kind === 'none' || held ? Math.min(v, POLL) : v);
              }}
              className="absolute inset-x-0 top-1 z-10 w-full cursor-pointer opacity-0"
            />
            {EVENTS.map((e) => {
              const x = ((e.t - T0) / (TEND - T0)) * 100;
              const passed = t >= e.t;
              return (
                <button
                  key={e.id}
                  onClick={() => {
                    if (decision.kind === 'go' || decision.kind === 'override') seek(e.t);
                    setEv(e);
                  }}
                  onMouseEnter={() => showTip(<TipBody title={e.label} accent="#ffd36b" rows={[['Time', fmtT(e.t)], ['Altitude', `${sampleOf(profile, Math.max(0, e.t)).alt} km`], ['Velocity', `${sampleOf(profile, Math.max(0, e.t)).vel} m/s`]]} foot={e.desc} />)}
                  onMouseLeave={hideTip}
                  className="absolute top-1.5 z-20 -translate-x-1/2"
                  style={{ left: `${x}%` }}
                >
                  <span className="block h-[11px] w-[11px] rotate-45 rounded-[2px] border transition hover:scale-150" style={{ background: passed ? '#ffd36b' : '#0c1528', borderColor: passed ? '#ffd36b' : '#5c6f92', boxShadow: passed ? '0 0 10px #ffd36b' : undefined }} />
                </button>
              );
            })}
          </div>
          <div className="relative h-4">
            {EVENTS.filter((e) => ['liftoff', 'maxq', 'meco', 'fairing', 'swap', 'seco'].includes(e.id)).map((e) => (
              <span key={e.id} className="absolute -translate-x-1/2 whitespace-nowrap text-[10px] text-slate-400" style={{ left: `${((e.t - T0) / (TEND - T0)) * 100}%` }}>
                {e.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      <DetailPanel open={!!ev} onClose={() => setEv(null)} tone="gold" title={ev?.label} subtitle={ev ? fmtT(ev.t) : ''} badge={<Pill tone="gold">Mission event</Pill>}>
        {ev && (
          <>
            <p className="text-[12.5px] leading-relaxed text-slate-300">{ev.desc}</p>
            <MetricGrid
              items={[
                { label: 'Altitude', value: sampleOf(profile, Math.max(0, ev.t)).alt.toFixed(1), unit: 'km' },
                { label: 'Velocity', value: sampleOf(profile, Math.max(0, ev.t)).vel, unit: 'm/s' },
                { label: 'Acceleration', value: sampleOf(profile, Math.max(0, ev.t)).acc, unit: 'g' },
                { label: 'Dynamic pressure', value: sampleOf(profile, Math.max(0, ev.t)).q, unit: 'kPa' },
              ]}
            />
            <Callout tone="info" icon={<Gauge size={13} />} title="Telemetry analytics">
              Every flight streams thousands of channels. Landing them in Snowflake alongside manufacturing, test and weather data lets engineers compare this event across all 99 flights and catch drift before it becomes an anomaly.
            </Callout>
            {ev.id === 'maxq' && (
              <Callout tone="warn" icon={<Gauge size={13} />} title="Weather sets the load">
                Upper-level wind shear adds aerodynamic load right around Max-Q — the reason launch teams balloon-sound the jet stream before every count. Today's settings put Max-Q at {maxQ.toFixed(1)} kPa vs {calmMaxQ.toFixed(1)} on a calm day.
              </Callout>
            )}
            {ev.id === 'swap' && (
              <Callout tone="ok" icon={<Battery size={13} />} title="Unique to Ember">
                Ember's electric-pump-fed Rutherford engines run on batteries — the second stage jettisons spent packs mid-flight to shed mass. Cold pads cost capacity, which shows up in the battery curve.
              </Callout>
            )}
            {ev.id === 'kick' && (
              <Callout tone="gold" icon={<Satellite size={13} />} title="Constellation replenishment">
                After the StratoSignal deal closes, launching replacement and next-generation satellites becomes an in-house cost. Nova (first launch now expected 2027) is sized for constellation deployment: ~13,000 kg to LEO.
              </Callout>
            )}
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Flag size={11} /> Profile is a simulated Ember-class ascent shaped by the weather settings; launch record is public.
            </div>
          </>
        )}
      </DetailPanel>
    </div>
  );
}
