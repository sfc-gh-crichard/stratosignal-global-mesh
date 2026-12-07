import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import * as satjs from 'satellite.js';
import type { OMMJsonObject } from 'satellite.js';
import gsap from 'gsap';
import { Orbit, AlertTriangle, Rewind, Radar, Play, Satellite, Gauge } from 'lucide-react';
import { SpaceCanvas, Earth } from '@/engines/globe/Globe';
import { Constellation } from '@/engines/globe/Constellation';
import { ObjectCloud, type CloudObject } from '@/engines/globe/ObjectCloud';
import { simClock, useStratoSignal, gmstAt, useClockDisplay, type SatState, type StratoSignalData } from '@/engines/orbits';
import { useJson } from '@/lib/data';
import { latLonToVec3, eciToScene } from '@/lib/geo';
import { fmtLatLon, fmtUtc } from '@/lib/format';
import { DetailPanel, Pill, Section, MetricGrid, Callout, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Loading, Kpi, Legend } from '@/ui/kit';
import { EChart } from '@/ui/EChart';
import { rng, gauss } from '@/lib/rand';

interface ConjEvent {
  primary: string;
  primaryNorad: number;
  secondary: string;
  secondaryNorad: number;
  secondarySrc: string;
  tca: string;
  missKm: number;
  relVelKms: number;
  lat: number;
  lon: number;
  altKm: number;
}

const tier = (km: number) => (km < 5 ? 'bad' : km < 25 ? 'warn' : 'ok') as 'bad' | 'warn' | 'ok';
const illustrativePc = (km: number) => {
  const s = 1.0;
  const R = 0.012;
  return ((R * R) / (2 * s * s)) * Math.exp(-(km * km) / (2 * s * s));
};

const camApi: { fly?: (v: THREE.Vector3, d?: number) => void } = {};
function CamRig() {
  const { camera, controls } = useThree();
  useEffect(() => {
    camApi.fly = (v, d = 2.2) => {
      const t = v.clone().normalize().multiplyScalar(d);
      gsap.to(camera.position, {
        x: t.x,
        y: t.y,
        z: t.z,
        duration: 2,
        ease: 'power3.inOut',
        onUpdate: () => {
          camera.lookAt(0, 0, 0);
          (controls as unknown as { update?: () => void })?.update?.();
        },
      });
    };
  }, [camera, controls]);
  return null;
}

function PairLine({ a, b, label }: { a: () => THREE.Vector3 | null; b: () => THREE.Vector3 | null; label: boolean }) {
  const geo = useMemo(() => new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)), []);
  const html = useRef<HTMLDivElement>(null);
  const mid = useRef<THREE.Group>(null);
  useFrame(() => {
    const pa = a();
    const pb = b();
    if (!pa || !pb) return;
    const p = geo.attributes.position as THREE.BufferAttribute;
    p.setXYZ(0, pa.x, pa.y, pa.z);
    p.setXYZ(1, pb.x, pb.y, pb.z);
    p.needsUpdate = true;
    geo.computeBoundingSphere();
    if (mid.current) mid.current.position.copy(pa).add(pb).multiplyScalar(0.5);
    if (html.current) html.current.textContent = `${(pa.distanceTo(pb) * 6371).toFixed(1)} km`;
  });
  return (
    <group>
      <lineSegments geometry={geo} raycast={() => null} frustumCulled={false}>
        <lineBasicMaterial color={new THREE.Color('#ffd36b').multiplyScalar(2)} toneMapped={false} />
      </lineSegments>
      {label && (
        <group ref={mid}>
          <Html center style={{ pointerEvents: 'none' }}>
            <div ref={html} className="mono glass-strong whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] text-gold" />
          </Html>
        </group>
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// 2009 collision replay (stylized, physically-motivated geometry)
// ---------------------------------------------------------------------------
const COLLISION_MS = Date.parse('2009-02-10T16:56:00Z');
const D2R = Math.PI / 180;

function orbitBasis(lat: number, raP: number, incDeg: number, descending: boolean) {
  const i = incDeg * D2R;
  let u = Math.asin(Math.sin(lat * D2R) / Math.sin(i));
  if (descending) u = Math.PI - u;
  const raan = raP - Math.atan2(Math.cos(i) * Math.sin(u), Math.cos(u));
  return { i, raan, u };
}
function eciOnOrbit(raan: number, i: number, u: number, r: number) {
  const x = r * (Math.cos(raan) * Math.cos(u) - Math.sin(raan) * Math.sin(u) * Math.cos(i));
  const y = r * (Math.sin(raan) * Math.cos(u) + Math.cos(raan) * Math.sin(u) * Math.cos(i));
  const z = r * (Math.sin(u) * Math.sin(i));
  return eciToScene({ x, y, z });
}

const FRAG = 1400;
function CollisionReplay({ phaseRef, debrisDaysRef }: { phaseRef: React.MutableRefObject<number>; debrisDaysRef: React.MutableRefObject<number> }) {
  const r = 1 + 789 / 6371;
  const geom = useMemo(() => {
    const gmst = gmstAt(COLLISION_MS);
    const raP = (97.9 * D2R + gmst) % (Math.PI * 2);
    const iri = orbitBasis(72.5, raP, 86.4, true);
    const kos = orbitBasis(72.5, raP, 74.0, false);
    const ring = (b: typeof iri) => Array.from({ length: 181 }, (_, k) => eciOnOrbit(b.raan, b.i, (k / 180) * Math.PI * 2, r));
    const R = rng('collision-2009');
    const frags = Array.from({ length: FRAG }, (_, k) => {
      const parent = k < FRAG * 0.3 ? iri : kos;
      return { parent, di: gauss(R) * 0.5 * D2R, draan: gauss(R) * 0.35 * D2R, dn: gauss(R) * 0.006, dr: gauss(R) * 0.012, iri: k < FRAG * 0.3, prec: gauss(R) * 0.0009 };
    });
    const impact = eciOnOrbit(iri.raan, iri.i, iri.u, r);
    return { iri, kos, ringIri: ring(iri), ringKos: ring(kos), frags, impact };
  }, [r]);

  const a = useRef<THREE.Mesh>(null);
  const b = useRef<THREE.Mesh>(null);
  const flash = useRef<THREE.Mesh>(null);
  const pts = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FRAG * 3), 3));
    const c = new Float32Array(FRAG * 3);
    geom.frags.forEach((f, k) => {
      const col = new THREE.Color(f.iri ? '#ff4d6a' : '#ffb648').multiplyScalar(1.6);
      c.set([col.r, col.g, col.b], k * 3);
    });
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  }, [geom]);
  const ptsRef = useRef<THREE.Points>(null);

  useFrame(() => {
    const ph = phaseRef.current;
    const approach = Math.min(1, ph);
    const du = (1 - approach) * 0.9;
    if (a.current && b.current) {
      a.current.visible = b.current.visible = ph < 1;
      a.current.position.copy(eciOnOrbit(geom.iri.raan, geom.iri.i, geom.iri.u - du, r));
      b.current.position.copy(eciOnOrbit(geom.kos.raan, geom.kos.i, geom.kos.u - du, r));
    }
    if (flash.current) {
      const f = ph - 1;
      flash.current.visible = f > 0 && f < 1.2;
      flash.current.position.copy(geom.impact);
      flash.current.scale.setScalar(0.01 + Math.max(0, f) * 0.12);
      (flash.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - f / 1.2);
    }
    if (ptsRef.current) {
      ptsRef.current.visible = ph > 1.05;
      const orbits = debrisDaysRef.current * 14.4 + Math.max(0, ph - 1) * 0.25;
      const p = pts.attributes.position as THREE.BufferAttribute;
      geom.frags.forEach((f, k) => {
        const u = f.parent.u + Math.PI * 2 * orbits * f.dn;
        const raan = f.parent.raan + f.draan * Math.min(1, orbits) + f.prec * orbits;
        const v = eciOnOrbit(raan, f.parent.i + f.di * Math.min(1, orbits * 4), u, r * (1 + f.dr * Math.min(1, orbits * 3)));
        p.setXYZ(k, v.x, v.y, v.z);
      });
      p.needsUpdate = true;
    }
  });

  const ringIriGeo = useMemo(() => new THREE.BufferGeometry().setFromPoints(geom.ringIri), [geom]);
  const ringKosGeo = useMemo(() => new THREE.BufferGeometry().setFromPoints(geom.ringKos), [geom]);
  return (
    <group>
      <lineLoop geometry={ringIriGeo} raycast={() => null}>
        <lineBasicMaterial color="#4cc9ff" transparent opacity={0.5} />
      </lineLoop>
      <lineLoop geometry={ringKosGeo} raycast={() => null}>
        <lineBasicMaterial color="#ffb648" transparent opacity={0.5} />
      </lineLoop>
      <mesh ref={a}>
        <octahedronGeometry args={[0.016]} />
        <meshBasicMaterial color={new THREE.Color('#4cc9ff').multiplyScalar(4)} toneMapped={false} />
      </mesh>
      <mesh ref={b}>
        <octahedronGeometry args={[0.016]} />
        <meshBasicMaterial color={new THREE.Color('#ffb648').multiplyScalar(4)} toneMapped={false} />
      </mesh>
      <mesh ref={flash}>
        <sphereGeometry args={[1, 32, 32]} />
        <meshBasicMaterial color={new THREE.Color('#ffffff').multiplyScalar(6)} toneMapped={false} transparent opacity={1} depthWrite={false} />
      </mesh>
      <points ref={ptsRef} geometry={pts} raycast={() => null} frustumCulled={false}>
        <pointsMaterial size={0.012} vertexColors toneMapped={false} transparent opacity={0.95} depthWrite={false} blending={THREE.AdditiveBlending} />
      </points>
    </group>
  );
}

export default function ConjunctionTab() {
  const stratosignal = useStratoSignal();
  const { data: debris } = useJson<{ stratosignal33: OMMJsonObject[]; cosmos2251: OMMJsonObject[] }>('/data/orbits/debris.json');
  const { data: conj } = useJson<{ windowStart: string; hours: number; screened: number; events: ConjEvent[] }>('/data/orbits/conjunctions.json');
  const [mode, setMode] = useState<'today' | 'replay'>('today');
  const [sel, setSel] = useState<ConjEvent | null>(null);
  const [selDebris, setSelDebris] = useState<CloudObject | null>(null);
  const [showDebris, setShowDebris] = useState<'all' | 'iri' | 'kos'>('all');
  const irStates = useRef<SatState[] | null>(null);
  const dbStates = useRef<SatState[] | null>(null);
  const phaseRef = useRef(0);
  const daysRef = useRef(0);
  const [phase, setPhase] = useState(0);
  const [days, setDays] = useState(0);
  const [playing, setPlaying] = useState(false);
  const now = useClockDisplay(4);

  const cloud = useMemo<CloudObject[]>(() => {
    if (!debris) return [];
    const mk = (list: OMMJsonObject[], color: string, group: string) => list.map((o) => ({ rec: satjs.json2satrec(o), name: String(o.OBJECT_NAME), norad: Number(o.NORAD_CAT_ID), color, group }));
    return [...mk(debris.stratosignal33, '#ff4d6a', 'StratoSignal 33 debris'), ...mk(debris.cosmos2251, '#ffb648', 'Cosmos 2251 debris')];
  }, [debris]);
  const shownCloud = useMemo(() => (showDebris === 'all' ? cloud : cloud.filter((c) => (showDebris === 'iri' ? c.group.startsWith('StratoSignal') : c.group.startsWith('Cosmos')))), [cloud, showDebris]);
  const cloudIdx = useMemo(() => new Map(shownCloud.map((c, i) => [c.norad, i])), [shownCloud]);

  useEffect(() => {
    simClock.t = Date.parse('2026-11-05T00:00:00Z');
    simClock.speed = 30;
    simClock.paused = false;
  }, []);

  // replay timeline
  useEffect(() => {
    if (mode !== 'replay' || !playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      if (phaseRef.current < 2.3) phaseRef.current += dt / (phaseRef.current < 1 ? 6 : 1.2);
      else daysRef.current = Math.min(1100, daysRef.current + dt * 60);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const ui = setInterval(() => {
      setPhase(phaseRef.current);
      setDays(daysRef.current);
    }, 200);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(ui);
    };
  }, [mode, playing]);

  const startReplay = () => {
    setMode('replay');
    setSel(null);
    phaseRef.current = 0;
    daysRef.current = 0;
    setPlaying(true);
    simClock.t = COLLISION_MS;
    simClock.paused = true;
    const gm = gmstAt(COLLISION_MS);
    const p = latLonToVec3(72.5, 97.9, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), gm);
    setTimeout(() => camApi.fly?.(p, 2.4), 50);
  };
  const backToToday = () => {
    setMode('today');
    setPlaying(false);
    simClock.t = Date.parse('2026-11-05T00:00:00Z');
    simClock.paused = false;
    simClock.speed = 30;
  };

  const focusEvent = (e: ConjEvent) => {
    setSel(e);
    setSelDebris(null);
    simClock.t = Date.parse(e.tca) - 6 * 60000;
    simClock.speed = 3;
    simClock.paused = false;
    const gm = gmstAt(Date.parse(e.tca));
    const p = latLonToVec3(e.lat, e.lon, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), gm);
    camApi.fly?.(p, 1.75);
  };

  const distSeries = useMemo(() => {
    if (!sel || !stratosignal || !cloud.length) return null;
    const a = stratosignal.byNorad.get(sel.primaryNorad);
    const b = cloud.find((c) => c.norad === sel.secondaryNorad);
    if (!a || !b) return null;
    const tca = Date.parse(sel.tca);
    const out: [string, number][] = [];
    for (let s = -1200; s <= 1200; s += 10) {
      const d = new Date(tca + s * 1000);
      const pa = satjs.propagate(a.rec, d);
      const pb = satjs.propagate(b.rec, d);
      if (!pa || !pb) continue;
      out.push([d.toISOString(), Math.round(Math.hypot(pa.position.x - pb.position.x, pa.position.y - pb.position.y, pa.position.z - pb.position.z) * 100) / 100]);
    }
    return out;
  }, [sel, stratosignal, cloud]);

  if (!stratosignal || !debris || !conj) return <Loading label="Loading debris catalog & conjunction screen" />;
  const events = conj.events;
  const red = events.filter((e) => e.missKm < 5).length;
  const amber = events.filter((e) => e.missKm >= 5 && e.missKm < 25).length;

  const highlightCloud = new Set<number>([...(sel ? [sel.secondaryNorad] : []), ...(selDebris ? [selDebris.norad] : [])]);

  return (
    <div className="absolute inset-0">
      <SpaceCanvas camera={[2.2, 1.6, 2.6]} onPointerMissed={() => setSelDebris(null)}>
        <Suspense fallback={null}>
          <Earth />
        </Suspense>
        {mode === 'today' ? (
          <>
            <Constellation data={stratosignal} showLinks={false} showOrbits={false} selected={sel?.primaryNorad ?? null} statesRef={irStates} coreSize={0.8} onHover={(s) => (s ? showTip(<TipBody title={s.name} accent="#4cc9ff" rows={[['Plane', s.plane ? `P${s.plane}` : 'spare'], ['Role', 'StratoSignal NEXT']]} />) : hideTip())} />
            <ObjectCloud
              objects={shownCloud}
              highlight={highlightCloud}
              statesRef={dbStates}
              onHover={(o) => (o ? showTip(<TipBody title={o.name} accent={o.color} rows={[['Catalog #', String(o.norad)], ['Origin', o.group]]} foot="Real fragment · click for orbit detail" />) : hideTip())}
              onSelect={(o) => {
                setSelDebris(o);
                setSel(null);
              }}
            />
            {sel && (
              <PairLine
                label
                a={() => {
                  const s = stratosignal.byNorad.get(sel.primaryNorad);
                  return s && irStates.current?.[s.idx]?.ok ? irStates.current[s.idx].pos : null;
                }}
                b={() => {
                  const i = cloudIdx.get(sel.secondaryNorad);
                  return i !== undefined && dbStates.current?.[i]?.ok ? dbStates.current[i].pos : null;
                }}
              />
            )}
          </>
        ) : (
          <CollisionReplay phaseRef={phaseRef} debrisDaysRef={daysRef} />
        )}
        <CamRig />
      </SpaceCanvas>

      <div className="pointer-events-none absolute bottom-5 left-5 top-28 z-20 flex w-[340px] flex-col gap-3">
        <div className="glass pointer-events-auto rounded-xl p-3">
          <Segmented
            value={mode}
            onChange={(m) => (m === 'replay' ? startReplay() : backToToday())}
            options={[
              { value: 'today', label: <span className="flex items-center gap-1.5"><Radar size={12} />Today's screen</span> },
              { value: 'replay', label: <span className="flex items-center gap-1.5"><Rewind size={12} />2009 collision</span> },
            ]}
          />
          {mode === 'today' && (
            <div className="mt-2.5">
              <Segmented
                size="xs"
                value={showDebris}
                onChange={setShowDebris}
                options={[
                  { value: 'all', label: `All debris (${cloud.length})` },
                  { value: 'iri', label: `StratoSignal 33 (${debris.stratosignal33.length})` },
                  { value: 'kos', label: `Cosmos 2251 (${debris.cosmos2251.length})` },
                ]}
              />
              <div className="mt-2">
                <Legend items={[{ color: '#4cc9ff', label: 'StratoSignal NEXT' }, { color: '#ff4d6a', label: 'StratoSignal 33 debris' }, { color: '#ffb648', label: 'Cosmos 2251 debris' }]} />
              </div>
            </div>
          )}
        </div>

        {mode === 'today' ? (
          <>
            <div className="pointer-events-auto grid grid-cols-2 gap-2">
              <Kpi label="Debris tracked (real)" value={cloud.length} sub="from the 2009 collision" tone="#ffb648" icon={<Orbit size={11} />} />
              <Kpi label="Pairs screened" value={conj.screened} format={(v) => Math.round(v).toLocaleString()} sub={`next ${conj.hours} h · 30 s step`} tone="#4cc9ff" />
              <Kpi label="< 5 km approaches" value={red} sub={`+${amber} under 25 km`} tone="#ff4d6a" icon={<AlertTriangle size={11} />} />
              <Kpi label="Closest approach" value={events[0]?.missKm ?? 0} format={(v) => `${v.toFixed(2)} km`} sub={events[0] ? `${events[0].primary}` : ''} tone="#ff4d6a" />
            </div>
            <div className="glass pointer-events-auto min-h-0 flex-1 overflow-y-auto rounded-xl p-2">
              <div className="label px-2 pb-1 pt-1">Conjunctions · next 24 h · click to watch</div>
              {events.map((e) => {
                const t = tier(e.missKm);
                const c = t === 'bad' ? '#ff4d6a' : t === 'warn' ? '#ffb648' : '#23e5a0';
                return (
                  <button
                    key={`${e.primaryNorad}-${e.secondaryNorad}`}
                    onClick={() => focusEvent(e)}
                    onMouseEnter={() => showTip(<TipBody title={`${e.primary} × ${e.secondary}`} accent={c} rows={[['TCA', e.tca.replace('T', ' ').slice(0, 19)], ['Miss', `${e.missKm} km`], ['Closing speed', `${e.relVelKms} km/s`], ['Altitude', `${e.altKm} km`]]} />)}
                    onMouseLeave={hideTip}
                    className={`mb-0.5 w-full rounded-lg px-2.5 py-1.5 text-left transition hover:bg-white/5 ${sel === e ? 'bg-white/8' : ''}`}
                  >
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="truncate text-slate-200">
                        {e.primary.replace('STRATOSIGNAL', 'IRD')} <span className="text-slate-500">×</span> {e.secondary.replace(' DEB', '')}
                      </span>
                      <span className="mono shrink-0" style={{ color: c }}>
                        {e.missKm.toFixed(1)} km
                      </span>
                    </div>
                    <div className="mono mt-0.5 flex justify-between text-[10px] text-slate-500">
                      <span>TCA {e.tca.slice(11, 19)}Z</span>
                      <span>{e.relVelKms} km/s</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="glass pointer-events-auto rounded-xl p-3 text-[12.5px] leading-relaxed">
            <div className="label mb-1">February 10, 2009 · 16:56 UTC</div>
            <div className="text-white">First accidental hypervelocity collision between two intact satellites.</div>
            <div className="mt-2 space-y-1 text-slate-300">
              <div>• Active <b className="text-iri-300">StratoSignal 33</b> and defunct <b className="text-warn">Kosmos 2251</b></div>
              <div>• 789 km over northern Siberia</div>
              <div>• Closing speed ≈ 11.7 km/s</div>
              <div>• 2,000+ fragments cataloged — many still in orbit today</div>
            </div>
            <div className="mt-3">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>{phase < 1 ? 'Approach' : phase < 2.3 ? 'Impact' : 'Debris evolution'}</span>
                <span className="mono">{phase >= 2.3 ? `+${Math.round(days)} days` : `T-${Math.max(0, Math.round((1 - phase) * 60))}s`}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-gradient-to-r from-iri-400 via-warn to-bad" style={{ width: `${Math.min(100, (phase / 2.3) * 40 + (days / 1100) * 60)}%` }} />
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button onClick={startReplay} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white/8 py-2 text-[12px] text-slate-200 hover:bg-white/12">
                <Play size={13} /> Replay
              </button>
              <button onClick={backToToday} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-iri-500/20 py-2 text-[12px] font-medium text-iri-200 hover:bg-iri-500/30">
                <Radar size={13} /> Today's real debris
              </button>
            </div>
            <div className="mt-2 text-[10.5px] text-slate-500">Replay geometry is illustrative (real inclinations, altitude and location); today's view uses real CelesTrak elements.</div>
          </div>
        )}
      </div>

      {mode === 'today' && (
        <div className="glass pointer-events-none absolute bottom-5 right-5 z-10 rounded-lg px-3 py-1.5 text-right">
          <div className="mono text-[12px] text-white">{fmtUtc(now)}</div>
          <div className="text-[10.5px] text-slate-500">SGP4 on public elements · hover any fragment</div>
        </div>
      )}

      <DetailPanel
        open={!!sel}
        onClose={() => setSel(null)}
        tone={sel ? (tier(sel.missKm) === 'bad' ? 'bad' : tier(sel.missKm) === 'warn' ? 'warn' : 'ok') : 'info'}
        title={sel ? `${sel.primary} × ${sel.secondary}` : ''}
        subtitle={sel ? `Time of closest approach ${sel.tca.replace('T', ' ').slice(0, 19)} UTC` : ''}
        badge={sel && <Pill tone={tier(sel.missKm)} pulse={sel.missKm < 5}>{sel.missKm < 5 ? 'Inside 5 km screening volume' : sel.missKm < 25 ? 'Watch' : 'Low concern'}</Pill>}
      >
        {sel && (
          <>
            <MetricGrid
              items={[
                { label: 'Miss distance', value: sel.missKm.toFixed(2), unit: 'km', tone: tier(sel.missKm) },
                { label: 'Closing speed', value: sel.relVelKms.toFixed(2), unit: 'km/s' },
                { label: 'Altitude', value: sel.altKm, unit: 'km' },
                { label: 'Pc (illustrative)', value: illustrativePc(sel.missKm).toExponential(1), hint: 'Assumes 1 km 1σ combined covariance, 12 m hard-body radius' },
              ]}
            />
            <Section title="Separation around TCA (computed live, SGP4)">
              <div className="h-[170px]">
                {distSeries && (
                  <EChart
                    notMerge
                    option={{
                      grid: { left: 44, right: 12, top: 12, bottom: 24 },
                      tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${v} km` },
                      xAxis: { type: 'time', axisLabel: { fontSize: 10, hideOverlap: true } },
                      yAxis: { type: 'log', min: 1, name: 'km (log)', nameTextStyle: { fontSize: 9 }, axisLabel: { fontSize: 10 } },
                      series: [
                        {
                          type: 'line',
                          data: distSeries,
                          showSymbol: false,
                          smooth: true,
                          lineStyle: { color: '#ffd36b', width: 2, shadowBlur: 10, shadowColor: '#ffd36b' },
                          areaStyle: { color: 'rgba(255,211,107,0.12)' },
                          markLine: { symbol: 'none', data: [{ yAxis: 5 }], lineStyle: { color: '#ff4d6a', type: 'dashed' }, label: { formatter: '5 km screen', color: '#ff4d6a', fontSize: 10 } },
                          markPoint: { symbol: 'pin', symbolSize: 36, itemStyle: { color: '#ff4d6a' }, data: [{ type: 'min', name: 'TCA' }], label: { fontSize: 9 } },
                        },
                      ],
                    }}
                  />
                )}
              </div>
            </Section>
            <KV
              rows={[
                ['Location at TCA', fmtLatLon(sel.lat, sel.lon)],
                ['Secondary origin', sel.secondarySrc],
                ['Secondary catalog #', String(sel.secondaryNorad)],
              ]}
            />
            <Callout tone={sel.missKm < 5 ? 'bad' : 'info'} icon={<Gauge size={13} />} title={sel.missKm < 5 ? 'Recommended: refine & prepare maneuver' : 'Recommended: monitor'}>
              {sel.missKm < 5
                ? 'Request a high-accuracy ephemeris for the secondary, refine covariance, and pre-plan a small along-track phasing burn about half an orbit before TCA. Apogee Launch-built propulsion telemetry and StratoSignal ops data in one place shorten that decision loop.'
                : 'Keep tracking; re-screen when new elements arrive (every few hours).'}
            </Callout>
            <div className="text-[11px] text-slate-500">Screen computed from public CelesTrak GP data — illustrative, not an operational conjunction assessment.</div>
          </>
        )}
      </DetailPanel>

      <DetailPanel open={!!selDebris} onClose={() => setSelDebris(null)} tone="warn" title={selDebris?.name} subtitle={selDebris ? `Catalog #${selDebris.norad} · ${selDebris.group}` : ''} badge={<Pill tone="warn">Real tracked fragment</Pill>}>
        {selDebris && <DebrisDetail o={selDebris} stratosignal={stratosignal} omm={[...debris.stratosignal33, ...debris.cosmos2251].find((x) => Number(x.NORAD_CAT_ID) === selDebris.norad)!} events={events.filter((e) => e.secondaryNorad === selDebris.norad)} onEvent={focusEvent} />}
      </DetailPanel>
    </div>
  );
}

function DebrisDetail({ o, omm, events, onEvent }: { o: CloudObject; stratosignal: StratoSignalData; omm: OMMJsonObject; events: ConjEvent[]; onEvent: (e: ConjEvent) => void }) {
  const mm = Number(omm.MEAN_MOTION);
  const a = Math.cbrt(398600.4418 / ((mm * 2 * Math.PI) / 86400) ** 2);
  const e = Number(omm.ECCENTRICITY);
  return (
    <>
      <MetricGrid
        items={[
          { label: 'Perigee', value: Math.round(a * (1 - e) - 6378), unit: 'km' },
          { label: 'Apogee', value: Math.round(a * (1 + e) - 6378), unit: 'km' },
          { label: 'Inclination', value: Number(omm.INCLINATION).toFixed(2), unit: '°' },
          { label: 'Period', value: (1440 / mm).toFixed(1), unit: 'min' },
        ]}
      />
      <KV rows={[['Elements epoch', String(omm.EPOCH).replace('T', ' ').slice(0, 19)], ['International designator', String(omm.OBJECT_ID)], ['B* drag term', Number(omm.BSTAR).toExponential(2)]]} />
      {events.length > 0 ? (
        <Section title="Upcoming approaches to StratoSignal NEXT">
          {events.map((ev) => (
            <button key={ev.primaryNorad} onClick={() => onEvent(ev)} className="mb-1 flex w-full justify-between rounded-md bg-white/[0.04] px-2.5 py-1.5 text-[12px] hover:bg-white/[0.08]">
              <span>{ev.primary}</span>
              <span className="mono text-warn">{ev.missKm} km</span>
            </button>
          ))}
        </Section>
      ) : (
        <Callout tone="ok" icon={<Satellite size={13} />} title="No close approaches in the next 24 h">
          This fragment does not come within the screened volume of any StratoSignal NEXT satellite in the current window.
        </Callout>
      )}
      <div className="text-[11px] text-slate-500">{o.group} · elements from CelesTrak</div>
    </>
  );
}
