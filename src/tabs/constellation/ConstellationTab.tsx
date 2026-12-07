import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import * as satjs from 'satellite.js';
import gsap from 'gsap';
import { Pause, Play, Crosshair, Compass, Satellite as SatIcon, RadioTower, MapPin, Wrench } from 'lucide-react';
import { SpaceCanvas, Earth, GeoMarker, useEarthGroup } from '@/engines/globe/Globe';
import { Constellation, type ColorMode } from '@/engines/globe/Constellation';
import {
  GROUND_STATIONS,
  MIN_ELEV_DEG,
  PLANE_COLORS,
  satHealth,
  simClock,
  STATUS_COLOR,
  useClockDisplay,
  useStratoSignal,
  type StratoSignalData,
  type Link,
  type Sat,
  type SatState,
} from '@/engines/orbits';
import { partsHealth, healthHex } from '@/engines/satParts';
import { latLonToVec3 } from '@/lib/geo';
import { fmtLatLon, fmtUtc } from '@/lib/format';
import { DetailPanel, Pill, Section, MetricGrid, KV, HealthBar, Callout } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Toggle, Legend, Loading } from '@/ui/kit';
import { EChart } from '@/ui/EChart';
import { useApp } from '@/app/store';
import { rng } from '@/lib/rand';

type Selection = { kind: 'sat'; norad: number } | { kind: 'station'; id: string } | { kind: 'point'; lat: number; lon: number } | null;

const camApi: { fly?: (dir: THREE.Vector3, dist?: number) => void; follow?: number | null } = {};

function CameraRig({ statesRef, data }: { statesRef: React.MutableRefObject<SatState[] | null>; data: StratoSignalData }) {
  const { camera, controls } = useThree();
  useEffect(() => {
    camApi.fly = (dir, dist = 2.7) => {
      const t = dir.clone().normalize().multiplyScalar(dist);
      gsap.to(camera.position, {
        x: t.x,
        y: t.y,
        z: t.z,
        duration: 1.8,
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
  }, [camera, controls]);
  useFrame(() => {
    if (camApi.follow == null || !statesRef.current) return;
    const s = data.byNorad.get(camApi.follow);
    if (!s) return;
    const st = statesRef.current[s.idx];
    if (!st?.ok) return;
    const target = st.pos.clone().normalize().multiplyScalar(camera.position.length());
    camera.position.lerp(target, 0.04);
    camera.lookAt(0, 0, 0);
  });
  return null;
}

/** Lines from a ground point to every satellite in view. */
function PointLinks({ lat, lon, visible, statesRef, data }: { lat: number; lon: number; visible: number[]; statesRef: React.MutableRefObject<SatState[] | null>; data: StratoSignalData }) {
  const earth = useEarthGroup();
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(20 * 6), 3));
    return g;
  }, []);
  const ground = useMemo(() => latLonToVec3(lat, lon, 1.002), [lat, lon]);
  useFrame(() => {
    if (!earth?.current || !statesRef.current) return;
    const w = earth.current.localToWorld(ground.clone());
    const p = geo.attributes.position as THREE.BufferAttribute;
    let k = 0;
    for (const norad of visible.slice(0, 20)) {
      const s = data.byNorad.get(norad);
      if (!s) continue;
      const st = statesRef.current[s.idx];
      p.setXYZ(k * 2, w.x, w.y, w.z);
      p.setXYZ(k * 2 + 1, st.pos.x, st.pos.y, st.pos.z);
      k++;
    }
    p.needsUpdate = true;
    geo.setDrawRange(0, k * 2);
    geo.computeBoundingSphere();
  });
  return (
    <lineSegments geometry={geo} raycast={() => null} frustumCulled={false}>
      <lineBasicMaterial color={new THREE.Color('#ffd36b').multiplyScalar(2)} toneMapped={false} transparent opacity={0.9} />
    </lineSegments>
  );
}

interface LookRow {
  norad: number;
  name: string;
  el: number;
  az: number;
  range: number;
}

function lookAnglesFrom(lat: number, lon: number, data: StratoSignalData, states: SatState[]): LookRow[] {
  const obs = { latitude: satjs.degreesToRadians(lat), longitude: satjs.degreesToRadians(lon), height: 0 };
  const rows: LookRow[] = [];
  for (const s of data.sats) {
    const st = states[s.idx];
    if (!st?.ok || s.role !== 'active') continue;
    const ecf = satjs.geodeticToEcf({ latitude: satjs.degreesToRadians(st.lat), longitude: satjs.degreesToRadians(st.lon), height: st.alt });
    const la = satjs.ecfToLookAngles(obs, ecf);
    const el = satjs.radiansToDegrees(la.elevation);
    if (el >= MIN_ELEV_DEG) rows.push({ norad: s.norad, name: s.name, el, az: (satjs.radiansToDegrees(la.azimuth) + 360) % 360, range: la.rangeSat });
  }
  return rows.sort((a, b) => b.el - a.el);
}

function handoffSeconds(lat: number, lon: number, s: Sat) {
  const obs = { latitude: satjs.degreesToRadians(lat), longitude: satjs.degreesToRadians(lon), height: 0 };
  for (let dt = 5; dt <= 900; dt += 5) {
    const d = new Date(simClock.t + dt * 1000);
    const pv = satjs.propagate(s.rec, d);
    if (!pv) break;
    const ecf = satjs.eciToEcf(pv.position, satjs.gstime(d));
    const el = satjs.radiansToDegrees(satjs.ecfToLookAngles(obs, ecf).elevation);
    if (el < MIN_ELEV_DEG) return dt;
  }
  return null;
}

function trafficSeries(key: string, base: number) {
  const r = rng(key);
  const pts: [string, number][] = [];
  const now = Date.UTC(2026, 10, 5, 12);
  for (let i = 0; i < 72; i++) {
    const t = now - (71 - i) * 5 * 60000;
    const diurnal = 0.75 + 0.25 * Math.sin((i / 72) * Math.PI * 2 + r() * 0.3);
    pts.push([new Date(t).toISOString(), Math.round(base * diurnal * (0.9 + r() * 0.2))]);
  }
  return pts;
}

function Spark({ data, color, name, unit }: { data: [string, number][]; color: string; name: string; unit: string }) {
  const option = useMemo(
    () => ({
      grid: { left: 36, right: 8, top: 10, bottom: 22 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${v.toLocaleString()} ${unit}` },
      xAxis: { type: 'time', axisLabel: { fontSize: 10, hideOverlap: true } },
      yAxis: { type: 'value', axisLabel: { fontSize: 10 }, splitNumber: 3 },
      series: [
        {
          name,
          type: 'line',
          data,
          smooth: true,
          showSymbol: false,
          lineStyle: { color, width: 2, shadowColor: color, shadowBlur: 10 },
          areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${color}66` }, { offset: 1, color: `${color}00` }] } },
        },
      ],
    }),
    [data, color, name, unit],
  );
  return (
    <div className="h-[130px]">
      <EChart option={option} />
    </div>
  );
}

export default function ConstellationTab() {
  const data = useStratoSignal();
  const statesRef = useRef<SatState[] | null>(null);
  const linksRef = useRef<Link[]>([]);
  const [colorMode, setColorMode] = useState<ColorMode>('plane');
  const [showOrbits, setShowOrbits] = useState(true);
  const [showLinks, setShowLinks] = useState(true);
  const [showFoot, setShowFoot] = useState(false);
  const [showStations, setShowStations] = useState(true);
  const [planes, setPlanes] = useState<number[] | null>(null);
  const [sel, setSel] = useState<Selection>(null);
  const [follow, setFollow] = useState(false);
  const [speed, setSpeed] = useState(simClock.speed);
  const [paused, setPaused] = useState(simClock.paused);
  const [looks, setLooks] = useState<LookRow[]>([]);
  const [handoff, setHandoff] = useState<number | null>(null);
  const now = useClockDisplay(4);
  const openTwin = useApp((s) => s.openTwin);

  useEffect(() => {
    simClock.t = Date.now();
    simClock.speed = 20;
    simClock.paused = false;
    setSpeed(20);
  }, []);

  useEffect(() => {
    camApi.follow = follow && sel?.kind === 'sat' ? sel.norad : null;
  }, [follow, sel]);

  // keep "in view" lists fresh for points and stations
  useEffect(() => {
    if (!data || !sel || sel.kind === 'sat') return;
    const where = sel.kind === 'point' ? sel : GROUND_STATIONS.find((g) => g.id === sel.id)!;
    const tick = () => {
      if (!statesRef.current) return;
      const rows = lookAnglesFrom(where.lat, where.lon, data, statesRef.current);
      setLooks(rows);
      const best = rows[0] && data.byNorad.get(rows[0].norad);
      setHandoff(best ? handoffSeconds(where.lat, where.lon, best) : null);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [sel, data]);

  const counts = useMemo(() => {
    if (!data) return { active: 0, spare: 0, watch: 0, critical: 0 };
    let watch = 0;
    let critical = 0;
    for (const s of data.sats) {
      const h = satHealth(s);
      if (h.status === 'watch') watch++;
      if (h.status === 'critical') critical++;
    }
    return { active: data.sats.filter((s) => s.role === 'active').length, spare: data.sats.filter((s) => s.role === 'spare').length, watch, critical };
  }, [data]);

  if (!data) return <Loading label="Loading StratoSignal NEXT orbital elements" />;

  const selSat = sel?.kind === 'sat' ? data.byNorad.get(sel.norad) ?? null : null;
  const selState = selSat && statesRef.current ? statesRef.current[selSat.idx] : null;
  const selStation = sel?.kind === 'station' ? GROUND_STATIONS.find((g) => g.id === sel.id) ?? null : null;

  const selectSat = (s: Sat) => {
    setSel({ kind: 'sat', norad: s.norad });
    const st = statesRef.current?.[s.idx];
    if (st?.ok && !follow) camApi.fly?.(st.pos, 2.5);
  };

  const satTip = (s: Sat) => {
    const h = satHealth(s);
    const st = statesRef.current?.[s.idx];
    showTip(
      <TipBody
        title={s.name}
        accent={STATUS_COLOR[h.status]}
        rows={[
          ['Plane / slot', s.plane ? `P${s.plane} · S${s.slot}` : 'In-orbit spare'],
          ['Altitude', st ? `${st.alt.toFixed(0)} km` : '—'],
          ['Position', st ? fmtLatLon(st.lat, st.lon) : '—'],
          ['Health', `${h.score} · ${h.status}`],
        ]}
        foot={h.issue ? `⚠ ${h.issue}` : 'Click for live telemetry & health'}
      />,
    );
  };

  const linkCount = linksRef.current.length;
  const parts = selSat ? partsHealth(selSat).sort((a, b) => a.health - b.health) : [];

  return (
    <div className="absolute inset-0">
      <SpaceCanvas onPointerMissed={() => setSel(null)} camera={[1.6, 1.4, 3.4]}>
        <Suspense fallback={null}>
          <Earth
            onEarthClick={(lat, lon) => setSel({ kind: 'point', lat, lon })}
          >
            {showStations &&
              GROUND_STATIONS.map((g) => (
                <GeoMarker
                  key={g.id}
                  lat={g.lat}
                  lon={g.lon}
                  color={g.id === 'leesburg' ? '#ffd36b' : '#23e5a0'}
                  onClick={() => setSel({ kind: 'station', id: g.id })}
                  onHover={(on) => (on ? showTip(<TipBody title={g.name} accent="#23e5a0" rows={[['Role', g.kind], ['Load', `${Math.round(g.load * 100)}%`]]} foot="Click for satellites in view" />) : hideTip())}
                />
              ))}
            {sel?.kind === 'point' && <GeoMarker lat={sel.lat} lon={sel.lon} color="#ffd36b" size={0.014} height={0.05} />}
            {sel && sel.kind !== 'sat' && (
              <PointLinks lat={sel.kind === 'point' ? sel.lat : selStation!.lat} lon={sel.kind === 'point' ? sel.lon : selStation!.lon} visible={looks.map((l) => l.norad)} statesRef={statesRef} data={data} />
            )}
          </Earth>
        </Suspense>
        <Constellation
          data={data}
          colorMode={colorMode}
          showLinks={showLinks}
          showOrbits={showOrbits}
          showFootprints={showFoot}
          planeFilter={planes}
          selected={selSat?.norad ?? null}
          highlight={sel && sel.kind !== 'sat' ? new Set(looks.map((l) => l.norad)) : null}
          statesRef={statesRef}
          linksRef={linksRef}
          onHover={(s) => (s ? satTip(s) : hideTip())}
          onSelect={selectSat}
        />
        <CameraRig statesRef={statesRef} data={data} />
      </SpaceCanvas>

      {/* Controls */}
      <div className="pointer-events-none absolute left-5 top-28 z-20 flex w-[260px] flex-col gap-3">
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="label mb-2">Color satellites by</div>
          <Segmented
            value={colorMode}
            onChange={setColorMode}
            options={[
              { value: 'plane', label: 'Orbital plane' },
              { value: 'health', label: 'Health' },
            ]}
          />
          <div className="mt-3 grid grid-cols-1 gap-0.5">
            <Toggle on={showOrbits} onChange={setShowOrbits} label="Orbit rings" />
            <Toggle on={showLinks} onChange={setShowLinks} label="Crosslink mesh (live)" color="#9d7bff" />
            <Toggle on={showFoot} onChange={setShowFoot} label="48-beam footprints" color="#23e5c8" />
            <Toggle on={showStations} onChange={setShowStations} label="Gateways & SNOC" color="#23e5a0" />
          </div>
          <div className="label mb-1.5 mt-3">Planes</div>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5, 6].map((p) => {
              const on = !planes || planes.includes(p);
              return (
                <button
                  key={p}
                  onClick={() => {
                    const cur = planes ?? [1, 2, 3, 4, 5, 6];
                    const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p].sort();
                    setPlanes(next.length === 6 || next.length === 0 ? null : next);
                  }}
                  onMouseEnter={() => showTip(<TipBody title={`Orbital plane ${p}`} accent={PLANE_COLORS[p - 1]} rows={[['RAAN', `${data.planeRaan[p - 1].toFixed(1)}°`], ['Satellites', '11 active'], ['Seam neighbor', p === 1 || p === 6 ? 'Yes — counter-rotating' : 'No']]} foot="Click to toggle" />)}
                  onMouseLeave={hideTip}
                  className="mono h-7 flex-1 rounded-md text-[11px] font-semibold transition"
                  style={{ background: on ? `${PLANE_COLORS[p - 1]}30` : 'rgba(255,255,255,0.04)', color: on ? PLANE_COLORS[p - 1] : '#5c6f92', border: `1px solid ${on ? PLANE_COLORS[p - 1] + '66' : 'transparent'}` }}
                >
                  P{p}
                </button>
              );
            })}
          </div>
        </div>

        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="label mb-1">Simulation time (UTC)</div>
          <div className="mono text-[14px] text-white">{fmtUtc(now)}</div>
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
            {[1, 20, 120, 600].map((s) => (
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
          </div>
          <div className="mt-2 flex gap-1.5">
            <button onClick={() => camApi.fly?.(new THREE.Vector3(0.05, 1, 0.05), 3)} className="flex flex-1 items-center justify-center gap-1 rounded-md bg-white/5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10">
              <Compass size={12} /> North Pole
            </button>
            <button
              onClick={() => {
                simClock.t = Date.now();
              }}
              className="flex flex-1 items-center justify-center gap-1 rounded-md bg-white/5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
            >
              <Crosshair size={12} /> Now
            </button>
          </div>
        </div>
      </div>

      {/* KPI strip */}
      <div className="pointer-events-none absolute bottom-5 left-5 z-20 flex flex-col gap-2">
        <div className="pointer-events-auto flex gap-2">
          {[
            { label: 'Active satellites', v: counts.active, c: '#4cc9ff', tip: 'Operational shell ~777 km, from CelesTrak elements' },
            { label: 'In-orbit spares', v: counts.spare, c: '#8aa0c4', tip: 'Lower storage orbits — drift into a plane via nodal precession' },
            { label: 'Crosslinks up', v: linkCount, c: '#9d7bff', tip: 'In-plane + cross-plane links right now (cross-plane links drop above ±68°, none across the seam)' },
            { label: 'Watch / critical', v: `${counts.watch} / ${counts.critical}`, c: '#ffb648', tip: 'Simulated predictive-maintenance status — switch to Health coloring' },
          ].map((k) => (
            <button
              key={k.label}
              onClick={() => k.label.startsWith('Watch') && setColorMode('health')}
              onMouseEnter={() => showTip(<TipBody title={k.label} accent={k.c} rows={[]} foot={k.tip} />)}
              onMouseLeave={hideTip}
              className="glass rounded-xl px-3.5 py-2 text-left"
            >
              <div className="label">{k.label}</div>
              <div className="mono text-[20px] font-semibold" style={{ color: k.c, textShadow: `0 0 16px ${k.c}66` }}>
                {k.v}
              </div>
            </button>
          ))}
        </div>
        <FleetStrip data={data} selected={selSat?.norad ?? null} onPick={selectSat} onHover={satTip} />
        <div className="glass pointer-events-auto rounded-lg px-3 py-1.5">
          {colorMode === 'plane' ? (
            <Legend items={[...PLANE_COLORS.map((c, i) => ({ color: c, label: `Plane ${i + 1}` })), { color: '#8aa0c4', label: 'Spare' }]} />
          ) : (
            <Legend items={[{ color: STATUS_COLOR.nominal, label: 'Nominal' }, { color: STATUS_COLOR.watch, label: 'Watch' }, { color: STATUS_COLOR.critical, label: 'Critical (pulsing)' }]} />
          )}
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-5 right-5 z-10 text-right text-[11px] text-slate-500">
        Click any satellite, gateway, or anywhere on Earth · drag to orbit · scroll to zoom
      </div>

      {/* Detail drawer */}
      <DetailPanel
        open={!!selSat}
        onClose={() => setSel(null)}
        title={selSat?.name}
        subtitle={selSat && `${selSat.plane ? `Plane ${selSat.plane} · Slot ${selSat.slot}` : 'In-orbit spare'} · NORAD ${selSat.norad} · ${selSat.intl}`}
        tone={selSat ? (satHealth(selSat).status === 'critical' ? 'bad' : satHealth(selSat).status === 'watch' ? 'warn' : 'ok') : 'info'}
        badge={selSat && <Pill tone={satHealth(selSat).status === 'critical' ? 'bad' : satHealth(selSat).status === 'watch' ? 'warn' : 'ok'} pulse={satHealth(selSat).status !== 'nominal'}>Health {satHealth(selSat).score} · {satHealth(selSat).status}</Pill>}
      >
        {selSat && (
          <>
            <MetricGrid
              items={[
                { label: 'Altitude', value: selState?.ok ? selState.alt.toFixed(1) : '—', unit: 'km' },
                { label: 'Velocity', value: selState?.ok ? (selState.vel * 3600).toFixed(0) : '—', unit: 'km/h' },
                { label: 'Sub-point', value: selState?.ok ? fmtLatLon(selState.lat, selState.lon) : '—' },
                { label: 'Crosslinks', value: linksRef.current.filter((l) => data.sats[l.a].norad === selSat.norad || data.sats[l.b].norad === selSat.norad).length, unit: 'of 4' },
              ]}
            />
            <div className="flex gap-2">
              <button onClick={() => setFollow((f) => !f)} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-[12px] font-medium ${follow ? 'bg-iri-500/25 text-iri-200' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}>
                <Crosshair size={13} /> {follow ? 'Following' : 'Follow satellite'}
              </button>
              <button onClick={() => openTwin(selSat.norad)} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-iri-500/20 py-2 text-[12px] font-medium text-iri-200 hover:bg-iri-500/30">
                <Wrench size={13} /> Open digital twin
              </button>
            </div>
            {satHealth(selSat).issue && (
              <Callout tone={satHealth(selSat).status === 'critical' ? 'bad' : 'warn'} title="Predictive maintenance alert">
                {satHealth(selSat).issue}. Model forecasts this component crossing its operating limit — see the digital twin for remaining useful life and recommended actions.
              </Callout>
            )}
            <Section title="Subsystem health (worst first)">
              <div className="space-y-0.5">
                {parts.slice(0, 7).map((p) => (
                  <HealthBar key={p.part.id} label={p.part.name} value={p.health} sub={p.rulDays ? `RUL ${p.rulDays}d` : undefined} onClick={() => openTwin(selSat.norad)} />
                ))}
              </div>
            </Section>
            <Section title="Active user sessions · last 6 h">
              <Spark data={trafficSeries(`sess-${selSat.norad}`, 900 + (selSat.norad % 400))} color="#4cc9ff" name="Sessions" unit="sessions" />
            </Section>
            <KV
              rows={[
                ['Launched', `${selSat.launched} · SpaceX Falcon 9`],
                ['Orbit', `${selSat.altKm} km · ${(selSat.omm.INCLINATION as number).toFixed(2)}° incl.`],
                ['Period', `${(1440 / (selSat.omm.MEAN_MOTION as number)).toFixed(1)} min`],
                ['Elements epoch', String(selSat.omm.EPOCH).replace('T', ' ').slice(0, 19)],
              ]}
            />
            <div className="text-[11px] text-slate-500">Position: SGP4 propagation of public CelesTrak elements in your browser. Health and sessions: simulated.</div>
          </>
        )}
      </DetailPanel>

      <DetailPanel
        open={sel?.kind === 'point' || sel?.kind === 'station'}
        onClose={() => setSel(null)}
        tone={sel?.kind === 'station' ? 'ok' : 'gold'}
        title={selStation ? selStation.name : sel?.kind === 'point' ? `Coverage at ${fmtLatLon(sel.lat, sel.lon)}` : ''}
        subtitle={selStation ? selStation.kind : 'Satellites above the 8.2° minimum elevation from this point, right now'}
        badge={<Pill tone={looks.length ? 'ok' : 'bad'} pulse>{looks.length ? `${looks.length} satellite${looks.length > 1 ? 's' : ''} in view` : 'No satellite in view'}</Pill>}
      >
        <MetricGrid
          items={[
            { label: 'Serving satellite', value: looks[0]?.name.replace('STRATOSIGNAL ', 'IRD-') ?? '—' },
            { label: 'Elevation', value: looks[0] ? looks[0].el.toFixed(1) : '—', unit: '°' },
            { label: 'Slant range', value: looks[0] ? looks[0].range.toFixed(0) : '—', unit: 'km' },
            { label: 'Next handoff', value: handoff ? `${Math.floor(handoff / 60)}m ${handoff % 60}s` : '—', unit: 'sim' },
          ]}
        />
        <Section title="Satellites in view">
          <div className="space-y-1">
            {looks.map((l) => {
              const s = data.byNorad.get(l.norad)!;
              return (
                <button key={l.norad} onClick={() => selectSat(s)} className="flex w-full items-center justify-between rounded-md bg-white/[0.03] px-2.5 py-1.5 text-[12px] hover:bg-white/[0.07]">
                  <span className="flex items-center gap-2">
                    <SatIcon size={12} style={{ color: PLANE_COLORS[(s.plane ?? 1) - 1] }} /> {l.name}
                  </span>
                  <span className="mono text-slate-400">
                    el {l.el.toFixed(0)}° · az {l.az.toFixed(0)}° · {l.range.toFixed(0)} km
                  </span>
                </button>
              );
            })}
          </div>
        </Section>
        {selStation ? (
          <Section title="Gateway traffic · last 6 h (simulated)">
            <Spark data={trafficSeries(`gw-${selStation.id}`, 18000 * selStation.load)} color="#23e5a0" name="Sessions" unit="sessions" />
          </Section>
        ) : (
          <Callout tone="info" icon={<MapPin size={13} />} title="Pole-to-pole by design">
            StratoSignal's near-polar planes converge at the poles, so every point on Earth — ocean, ice cap or desert — always has at least one satellite above the horizon. Try clicking the Arctic or the middle of the Pacific.
          </Callout>
        )}
        {selStation && (
          <Callout tone="ok" icon={<RadioTower size={13} />} title="Mesh routing">
            Traffic can hop satellite-to-satellite over the crosslink mesh and land at whichever gateway is in view — no ground station is needed under the user.
          </Callout>
        )}
      </DetailPanel>
    </div>
  );
}

function FleetStrip({ data, selected, onPick, onHover }: { data: StratoSignalData; selected: number | null; onPick: (s: Sat) => void; onHover: (s: Sat) => void }) {
  const rows = [1, 2, 3, 4, 5, 6].map((p) => data.sats.filter((s) => s.plane === p).sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0)));
  const spares = data.sats.filter((s) => s.role === 'spare');
  return (
    <div className="glass pointer-events-auto rounded-xl p-2.5">
      <div className="label mb-1.5">Fleet health · plane × slot</div>
      <div className="flex gap-3">
        <div className="space-y-[3px]">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-[3px]">
              <span className="mono w-5 text-[9.5px]" style={{ color: PLANE_COLORS[i] }}>
                P{i + 1}
              </span>
              {r.map((s) => {
                const h = satHealth(s);
                return (
                  <button
                    key={s.norad}
                    onClick={() => onPick(s)}
                    onMouseEnter={() => onHover(s)}
                    onMouseLeave={hideTip}
                    className="h-3.5 w-3.5 rounded-[3px] transition hover:scale-125"
                    style={{ background: STATUS_COLOR[h.status], opacity: h.status === 'nominal' ? 0.55 : 1, boxShadow: selected === s.norad ? '0 0 0 2px #fff' : h.status === 'critical' ? `0 0 8px ${STATUS_COLOR.critical}` : undefined }}
                  />
                );
              })}
            </div>
          ))}
        </div>
        <div>
          <div className="mono mb-1 text-[9.5px] text-slate-400">SPARES</div>
          <div className="grid grid-cols-4 gap-[3px]">
            {spares.map((s) => (
              <button
                key={s.norad}
                onClick={() => onPick(s)}
                onMouseEnter={() => onHover(s)}
                onMouseLeave={hideTip}
                className="h-3.5 w-3.5 rounded-[3px] border border-slate-500/60 transition hover:scale-125"
                style={{ background: healthHex(satHealth(s).score) + '55', boxShadow: selected === s.norad ? '0 0 0 2px #fff' : undefined }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
