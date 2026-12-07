import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useLoader, useThree } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls, Stars, Html } from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import gsap from 'gsap';
import { Activity, Boxes, Eye, Flame, ScanLine, Wrench, Rocket, AlertTriangle, CalendarClock, Crosshair } from 'lucide-react';
import { StratoSignalNextModel, type ViewMode } from './StratoSignalNextModel';
import { useStratoSignal, satHealth, STATUS_COLOR, type Sat } from '@/engines/orbits';
import { PARTS, partById, partSeries, healthAtDay, healthHex, RECOMMENDATIONS, type PartGroup } from '@/engines/satParts';
import { useApp } from '@/app/store';
import { DetailPanel, Pill, Section, MetricGrid, Callout, HealthBar, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Loading } from '@/ui/kit';
import { EChart } from '@/ui/EChart';
import { rng } from '@/lib/rand';

const PART_POS: Record<string, [number, number, number]> = {
  bus: [0, 0, 0],
  mma: [0, -0.9, 0],
  adsb: [1.35, -1.05, 0.75],
  saL: [0, 0.25, -3.5],
  saR: [0, 0.25, 3.5],
  sada: [0, 0.25, 1.13],
  feeder1: [1.15, 1.1, -0.55],
  feeder2: [-1.15, 1.1, 0.55],
  xlFwd: [1.7, 0.2, 0],
  xlAft: [-1.7, 0.2, 0],
  xlPort: [0.25, 1.0, -0.75],
  xlStbd: [-0.25, 1.0, 0.75],
  ttc: [-0.45, 1.0, -0.2],
  st1: [0.75, 0.9, 0.55],
  st2: [-0.9, 0.9, -0.6],
  prop: [-1.0, -0.15, 0],
  battery: [0.6, -0.2, -0.45],
  obc: [0.6, -0.2, 0.5],
  rw1: [-0.15, 0.25, 0.3],
  rw2: [-0.45, 0.25, 0.3],
  rw3: [-0.45, 0.25, -0.3],
  rw4: [-0.15, 0.25, -0.3],
};

const GROUP_ORDER: PartGroup[] = ['Payload', 'Comms', 'Power', 'Attitude', 'Propulsion', 'Hosted', 'Structure'];

function EarthBelow() {
  const [day] = useLoader(THREE.TextureLoader, ['/textures/earth-blue-marble.jpg']);
  useMemo(() => {
    day.colorSpace = THREE.SRGBColorSpace;
  }, [day]);
  return (
    <group position={[0, -44, -6]} rotation={[0.3, 4.1, 0]}>
      <mesh>
        <sphereGeometry args={[38, 96, 64]} />
        <meshStandardMaterial map={day} roughness={0.95} metalness={0} color="#7f93b8" />
      </mesh>
      <mesh scale={1.025}>
        <sphereGeometry args={[38, 96, 64]} />
        <meshBasicMaterial color="#3aa8ff" transparent opacity={0.12} side={THREE.BackSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

const focusApi: { to?: (p: [number, number, number], dist?: number) => void; reset?: () => void } = {};
const LEFT_PANEL = 330; // left controls column (left-5 + 300 px + gap)
const DRAWER = 446; // part drawer (430 px + right-4)

/**
 * Keeps the spacecraft centred in the open gap between the side panels: shifts the projection toward the gap (animated
 * when the part drawer opens/closes) and pulls the camera back when the gap is narrow.
 */
function FocusRig({ drawerOpen }: { drawerOpen: boolean }) {
  const { camera, controls, size } = useThree();
  const aspectK = Math.max(1, 1.35 / Math.max(0.4, size.width / Math.max(1, size.height)));
  // Narrower free area -> step back so the whole spacecraft still fits.
  const fitFor = (open: boolean) => Math.max(1, Math.min(1.7, (size.width * 0.62) / Math.max(320, size.width - LEFT_PANEL - (open ? DRAWER : 0))));
  const shift = useRef({ px: 0 });
  useEffect(() => {
    camera.position.multiplyScalar(aspectK);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const pc = camera as THREE.PerspectiveCamera;
    // Centre of the free area, relative to the canvas centre (positive = right).
    const goalPx = (LEFT_PANEL + (size.width - (drawerOpen ? DRAWER : 0))) / 2 - size.width / 2;
    const s = shift.current;
    const tw = gsap.to(s, {
      px: goalPx,
      duration: 0.9,
      ease: 'power3.inOut',
      onUpdate: () => {
        pc.setViewOffset(size.width, size.height, -s.px, 0, size.width, size.height);
        pc.updateProjectionMatrix();
      },
    });
    return () => {
      tw.kill();
    };
  }, [camera, size.width, size.height, drawerOpen]);
  useEffect(() => {
    // Focusing a part always opens its drawer, so frame for the drawer-open gap.
    focusApi.to = (p, dist = 6.5) => {
      const c = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
      if (!c) return;
      const target = new THREE.Vector3(...p);
      const dir = camera.position.clone().sub(c.target).normalize();
      const pos = target.clone().addScaledVector(dir, dist * aspectK * fitFor(true));
      gsap.to(c.target, { x: target.x, y: target.y, z: target.z, duration: 1.4, ease: 'power3.inOut', onUpdate: () => c.update() });
      gsap.to(camera.position, { x: pos.x, y: pos.y, z: pos.z, duration: 1.4, ease: 'power3.inOut' });
    };
    focusApi.reset = () => {
      const c = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
      if (!c) return;
      const pos = new THREE.Vector3(7.5, 3.2, 8.5).multiplyScalar(aspectK * fitFor(drawerOpen));
      gsap.to(c.target, { x: 0, y: 0, z: 0, duration: 1.2, ease: 'power3.inOut', onUpdate: () => c.update() });
      gsap.to(camera.position, { x: pos.x, y: pos.y, z: pos.z, duration: 1.2, ease: 'power3.inOut' });
    };
    return () => {
      focusApi.to = undefined;
      focusApi.reset = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, controls, aspectK, size.width, drawerOpen]);
  return null;
}

function maintLog(sat: Sat, partId: string) {
  const r = rng(`log-${sat.norad}-${partId}`);
  const items = [
    'Telemetry threshold alert auto-opened',
    'Engineering review: trend confirmed against fleet baseline',
    'Software parameter upload (on-board limits)',
    'Increased sampling rate to 1 Hz',
    'Root-cause analysis attached (fleet pattern)',
  ];
  return items.slice(0, 3 + Math.floor(r() * 2)).map((t, i) => ({ t, d: new Date(Date.UTC(2026, 10, 5) - (i * 9 + Math.floor(r() * 7) + 2) * 86400000).toISOString().slice(0, 10) }));
}

export default function TwinTab() {
  const data = useStratoSignal();
  const focusNorad = useApp((s) => s.focusNorad);
  const [norad, setNorad] = useState<number | null>(null);
  const [mode, setMode] = useState<ViewMode>('real');
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [day, setDay] = useState(0);

  useEffect(() => {
    if (!data) return;
    if (focusNorad && data.byNorad.has(focusNorad)) setNorad(focusNorad);
    else if (norad === null) {
      const worst = [...data.sats].sort((a, b) => satHealth(a).score - satHealth(b).score)[0];
      setNorad(worst.norad);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, focusNorad]);

  const sat = data && norad !== null ? data.byNorad.get(norad)! : null;
  const sh = sat ? satHealth(sat) : null;

  useEffect(() => {
    if (sh?.part && selected === null) {
      const t = setTimeout(() => {
        setSelected(sh.part);
        focusApi.to?.(PART_POS[sh.part!] ?? [0, 0, 0], 8);
      }, 900);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [norad]);

  const health = useMemo(() => {
    if (!sat) return {};
    return Object.fromEntries(PARTS.map((p) => [p.id, healthAtDay(sat, p.id, day)]));
  }, [sat, day]);

  const sortedSats = useMemo(() => (data ? [...data.sats].sort((a, b) => satHealth(a).score - satHealth(b).score) : []), [data]);

  if (!data || !sat || !sh) return <Loading label="Building digital twin" />;

  const mean = PARTS.reduce((s, p) => s + Math.min(100, health[p.id]), 0) / PARTS.length;
  const minPart = PARTS.reduce((a, p) => (health[p.id] < health[a.id] ? p : a), PARTS[0]);
  const overall = Math.round(mean * 0.55 + Math.min(100, health[minPart.id]) * 0.45);
  const selPart = selected ? partById.get(selected)! : null;
  const selSeries = selPart ? partSeries(sat, selPart.id) : null;
  const beamIssue = sh.part === 'mma' ? 30 : null;

  const choose = (id: string) => {
    setSelected(id);
    focusApi.to?.(PART_POS[id] ?? [0, 0, 0], id === 'saL' || id === 'saR' ? 11 : 8);
  };

  const view = {
    mode,
    hovered,
    selected,
    health,
    failing: sh.part,
    beamIssue,
    onHover: (id: string | null) => {
      setHovered(id);
      if (!id) return hideTip();
      const p = partById.get(id)!;
      const s = partSeries(sat, id);
      showTip(
        <TipBody
          title={p.name}
          accent={healthHex(health[id])}
          rows={[
            ['Health', `${health[id]}`],
            [p.metric, `${(day === 0 ? s.current : s.forecast[Math.max(0, day - 1)]?.mean ?? s.current).toFixed(2)} ${p.unit}`],
            ['Limit', `${p.limit} ${p.unit}`],
            ['RUL', s.rulDays ? `${s.rulDays} days` : '> 120 days'],
          ]}
          foot={p.apogeeLaunch ? `🚀 ${p.apogeeLaunch}` : 'Click to see failure forecast'}
        />,
      );
    },
    onSelect: choose,
    onBeamHover: (b: number | null) => {
      if (b === null) return hideTip();
      const r = rng(`beam-${sat.norad}-${b}`);
      const issue = beamIssue === b;
      showTip(
        <TipBody
          title={`Spot beam ${b + 1} of 48`}
          accent={issue ? '#ff4d6a' : '#4cc9ff'}
          rows={[
            ['Load', `${Math.round(35 + r() * 60)}%`],
            ['Active channels', `${Math.round(40 + r() * 200)}`],
            ['Element health', issue ? '91.2% (dropouts)' : `${(99 + r()).toFixed(1)}%`],
          ]}
          foot={issue ? 'Beam 31 traffic being shifted to neighbor beams' : 'L-band, regenerative payload'}
        />,
      );
    },
  };

  const chartOption = selPart && selSeries ? buildChart(selPart, selSeries, day) : null;

  return (
    // Middle-click drags pan the spacecraft; stop the browser's auto-scroll from grabbing that button.
    <div className="absolute inset-0" onMouseDown={(e) => e.button === 1 && e.preventDefault()} onAuxClick={(e) => e.button === 1 && e.preventDefault()}>
      <Canvas dpr={[1, 1.75]} camera={{ position: [7.5, 3.2, 8.5], fov: 38 }} gl={{ antialias: true }} onPointerMissed={() => setSelected(null)}>
        <color attach="background" args={['#02050c']} />
        <Stars radius={200} depth={60} count={5000} factor={4} fade saturation={0} speed={0.3} />
        <ambientLight intensity={0.35} />
        <hemisphereLight args={['#bcd7ff', '#1b2b4a', 0.6]} />
        <directionalLight position={[9, 7, 5]} intensity={3.2} color="#fff4e2" />
        <directionalLight position={[-6, -3, -4]} intensity={0.6} color="#4c7dff" />
        <Environment resolution={256} frames={1}>
          <Lightformer form="rect" intensity={3} position={[5, 5, 5]} scale={[10, 5, 1]} color="#ffffff" />
          <Lightformer form="rect" intensity={1.5} position={[-5, 2, -5]} scale={[10, 3, 1]} color="#5aa0ff" />
          <Lightformer form="ring" intensity={2} position={[0, -6, 0]} scale={6} color="#2a6bff" />
        </Environment>
        <Suspense fallback={null}>
          <EarthBelow />
        </Suspense>
        <StratoSignalNextModel view={view} />
        {selPart && (
          <Html position={PART_POS[selPart.id]} center zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
            <div className="glass-strong whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px]" style={{ transform: 'translateY(-48px)' }}>
              <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: healthHex(health[selPart.id]) }} />
              <span className="font-semibold text-white">{selPart.name}</span>
              <span className="mono ml-2" style={{ color: healthHex(health[selPart.id]) }}>
                {health[selPart.id]}
              </span>
            </div>
          </Html>
        )}
        <OrbitControls
          makeDefault
          enablePan
          screenSpacePanning
          panSpeed={0.9}
          mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
          enableDamping
          minDistance={2.5}
          maxDistance={26}
          autoRotate={!selected && !hovered}
          autoRotateSpeed={0.35}
        />
        <FocusRig drawerOpen={!!selPart} />
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={0.9} intensity={1.0} radius={0.7} />
          <Vignette offset={0.25} darkness={0.7} />
        </EffectComposer>
      </Canvas>

      {/* Left panel */}
      <div className="pointer-events-none absolute bottom-5 left-5 top-28 z-20 flex w-[300px] flex-col gap-3">
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="label mb-1.5">Spacecraft</div>
          <select
            value={sat.norad}
            onChange={(e) => {
              setNorad(Number(e.target.value));
              setSelected(null);
            }}
            className="w-full rounded-lg border border-white/10 bg-ink-800 px-2.5 py-2 text-[13px] text-white outline-none focus:border-iri-400/60"
          >
            {sortedSats.map((s) => {
              const h = satHealth(s);
              return (
                <option key={s.norad} value={s.norad}>
                  {h.status === 'critical' ? '● ' : h.status === 'watch' ? '◐ ' : '○ '}
                  {s.name} — {s.plane ? `P${s.plane}S${s.slot}` : 'spare'} — {h.score}
                </option>
              );
            })}
          </select>
          <div className="mt-3 flex items-center gap-3">
            <HealthRing value={overall} />
            <div className="min-w-0 text-[12px]">
              <Pill tone={sh.status === 'critical' ? 'bad' : sh.status === 'watch' ? 'warn' : 'ok'} pulse={sh.status !== 'nominal'}>
                {sh.status}
              </Pill>
              <div className="mt-1.5 text-slate-300">
                Weakest: <span style={{ color: healthHex(health[minPart.id]) }}>{minPart.name}</span>
              </div>
              <div className="text-slate-500">
                {sat.plane ? `Plane ${sat.plane} · Slot ${sat.slot}` : 'In-orbit spare'} · launched {sat.launched}
              </div>
            </div>
          </div>
          <div className="mt-3">
            <Segmented
              size="xs"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'real', label: <span className="flex items-center gap-1"><Eye size={11} />Real</span> },
                { value: 'heat', label: <span className="flex items-center gap-1"><Flame size={11} />Health</span> },
                { value: 'xray', label: <span className="flex items-center gap-1"><ScanLine size={11} />X-ray</span> },
                { value: 'exploded', label: <span className="flex items-center gap-1"><Boxes size={11} />Exploded</span> },
              ]}
            />
          </div>
          <div className="mt-3">
            <div className="flex items-center justify-between">
              <span className="label flex items-center gap-1">
                <CalendarClock size={11} /> Time travel
              </span>
              <span className="mono text-[11px]" style={{ color: day > 0 ? '#9d7bff' : day < 0 ? '#8aa0c4' : '#4cc9ff' }}>
                {day === 0 ? 'Today' : day > 0 ? `+${day} days (forecast)` : `${day} days`}
              </span>
            </div>
            <input type="range" min={-180} max={120} value={day} onChange={(e) => setDay(Number(e.target.value))} className="mt-1.5 w-full accent-[#4cc9ff]" />
            <div className="mono flex justify-between text-[9.5px] text-slate-500">
              <span>−180d</span>
              <span>today</span>
              <span>+120d</span>
            </div>
          </div>
        </div>
        <div className="glass pointer-events-auto min-h-0 flex-1 overflow-y-auto rounded-xl p-2">
          {GROUP_ORDER.map((g) => (
            <div key={g} className="mb-1.5">
              <div className="label px-2 pb-0.5 pt-1">{g}</div>
              {PARTS.filter((p) => p.group === g).map((p) => (
                <div key={p.id} onMouseEnter={() => setHovered(p.id)} onMouseLeave={() => setHovered(null)}>
                  <HealthBar label={p.name} value={Math.min(100, health[p.id])} active={selected === p.id} sub={partSeries(sat, p.id).rulDays ? `${partSeries(sat, p.id).rulDays}d` : undefined} onClick={() => choose(p.id)} />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <div
        className="pointer-events-none absolute bottom-5 z-10 flex -translate-x-1/2 items-center gap-3 text-[11.5px] text-slate-500 transition-[left] duration-700"
        style={{ left: `calc(${LEFT_PANEL}px + (100% - ${LEFT_PANEL + (selPart ? DRAWER : 0)}px) / 2)` }}
      >
        <span className="whitespace-nowrap">Drag to orbit · scroll to zoom · middle-drag to pan</span>
        <button onClick={() => focusApi.reset?.()} className="pointer-events-auto flex items-center gap-1 rounded-md bg-white/8 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/15" title="Re-center the spacecraft">
          <Crosshair size={11} /> Recenter
        </button>
      </div>

      <DetailPanel
        open={!!selPart}
        onClose={() => setSelected(null)}
        width={430}
        tone={selPart ? (health[selPart.id] < 60 ? 'bad' : health[selPart.id] < 80 ? 'warn' : 'ok') : 'info'}
        title={selPart?.name}
        subtitle={selPart && `${selPart.group} · ${sat.name}`}
        badge={
          selPart && (
            <div className="flex flex-wrap gap-1.5">
              <Pill tone={health[selPart.id] < 60 ? 'bad' : health[selPart.id] < 80 ? 'warn' : 'ok'} pulse={health[selPart.id] < 80}>
                Health {health[selPart.id]}
              </Pill>
              {selSeries?.rulDays && <Pill tone="violet">RUL {selSeries.rulDays} days</Pill>}
            </div>
          )
        }
      >
        {selPart && selSeries && (
          <>
            <p className="text-[12.5px] leading-relaxed text-slate-300">{selPart.desc}</p>
            <MetricGrid
              cols={3}
              items={[
                { label: selPart.metric, value: selSeries.current.toFixed(2), unit: selPart.unit },
                { label: 'Limit', value: selPart.limit, unit: selPart.unit },
                { label: 'Predicted breach', value: selSeries.rulDays ? new Date(Date.UTC(2026, 10, 5) + selSeries.rulDays * 86400000).toISOString().slice(5, 10) : 'none', tone: selSeries.rulDays ? 'bad' : 'ok' },
              ]}
            />
            <Section title="Telemetry history & forecast" right={<span className="text-[10.5px] text-slate-500">hover for exact values</span>}>
              <div className="h-[220px]">{chartOption && <EChart option={chartOption} notMerge />}</div>
            </Section>
            {sh.part === selPart.id ? (
              <Callout tone={health[selPart.id] < 60 ? 'bad' : 'warn'} icon={<AlertTriangle size={13} />} title="Recommended action">
                {RECOMMENDATIONS[selPart.id] ?? 'Increase monitoring cadence and compare against fleet baseline.'}
              </Callout>
            ) : (
              <Callout tone="ok" icon={<Activity size={13} />} title="Within normal aging envelope">
                Trend is consistent with the fleet baseline for a {2026 - sat.launched}-year-old spacecraft. No action required.
              </Callout>
            )}
            {selPart.apogeeLaunch && (
              <Callout tone="gold" icon={<Rocket size={13} />} title="Built in-house after the deal closes">
                {selPart.apogeeLaunch} — spares, root-cause data and next-gen designs stay inside one company.
              </Callout>
            )}
            <Section title="Same component across the fleet (worst 8)">
              <FleetCompare partId={selPart.id} sats={data.sats} current={sat.norad} onPick={(n) => setNorad(n)} />
            </Section>
            {sh.part === selPart.id && (
              <Section title="Maintenance log">
                <KV rows={maintLog(sat, selPart.id).map((l) => [l.d, l.t])} />
              </Section>
            )}
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Wrench size={11} /> Simulated telemetry · model: degradation trend + uncertainty band
            </div>
          </>
        )}
      </DetailPanel>
    </div>
  );
}

function HealthRing({ value }: { value: number }) {
  const c = healthHex(value);
  const r = 26;
  const circ = 2 * Math.PI * r;
  return (
    <svg width="68" height="68" viewBox="0 0 68 68" className="shrink-0">
      <circle cx="34" cy="34" r={r} stroke="rgba(255,255,255,0.08)" strokeWidth="6" fill="none" />
      <circle cx="34" cy="34" r={r} stroke={c} strokeWidth="6" fill="none" strokeDasharray={`${(value / 100) * circ} ${circ}`} strokeLinecap="round" transform="rotate(-90 34 34)" style={{ filter: `drop-shadow(0 0 6px ${c})`, transition: 'stroke-dasharray .6s' }} />
      <text x="34" y="38" textAnchor="middle" className="mono" fill="#fff" fontSize="15" fontWeight="600">
        {value}
      </text>
    </svg>
  );
}

function FleetCompare({ partId, sats, current, onPick }: { partId: string; sats: Sat[]; current: number; onPick: (n: number) => void }) {
  const rows = sats
    .map((s) => ({ s, h: Math.min(100, partSeries(s, partId).health) }))
    .sort((a, b) => a.h - b.h)
    .slice(0, 8);
  return (
    <div className="space-y-1">
      {rows.map(({ s, h }) => (
        <button key={s.norad} onClick={() => onPick(s.norad)} className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-[11.5px] hover:bg-white/5 ${s.norad === current ? 'bg-white/8' : ''}`}>
          <span className="w-24 truncate text-left text-slate-300">{s.name}</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
            <span className="block h-full rounded-full" style={{ width: `${h}%`, background: healthHex(h) }} />
          </span>
          <span className="mono w-7 text-right" style={{ color: healthHex(h) }}>
            {h}
          </span>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[satHealth(s).status] }} />
        </button>
      ))}
    </div>
  );
}

function buildChart(p: (typeof PARTS)[number], s: ReturnType<typeof partSeries>, day: number) {
  const hist = s.days.map((d, i) => [d, s.values[i]]);
  const fc = s.forecast.map((f) => [f.day, f.mean]);
  const lo = s.forecast.map((f) => [f.day, f.lo]);
  const band = s.forecast.map((f) => [f.day, f.hi - f.lo]);
  const cross = s.rulDays ? s.forecast[s.rulDays - 1] : null;
  const scrub = day === 0 ? null : day < 0 ? s.days[s.days.length - 1 + day] : s.forecast[day - 1]?.day;
  return {
    grid: { left: 44, right: 14, top: 18, bottom: 28 },
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => (typeof v === 'number' ? `${v.toFixed(3)} ${p.unit}` : v) },
    xAxis: { type: 'time', axisLabel: { fontSize: 10, hideOverlap: true } },
    yAxis: { type: 'value', scale: true, axisLabel: { fontSize: 10 }, splitNumber: 4 },
    series: [
      {
        name: 'Observed',
        type: 'line',
        data: hist,
        showSymbol: false,
        lineStyle: { color: '#4cc9ff', width: 1.6 },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(76,201,255,0.25)' }, { offset: 1, color: 'rgba(76,201,255,0)' }] } },
        markLine: {
          symbol: 'none',
          silent: false,
          label: { color: '#ff4d6a', formatter: `Limit ${p.limit} ${p.unit}`, fontSize: 10, position: 'insideStartTop' },
          lineStyle: { color: '#ff4d6a', type: 'dashed', width: 1.2 },
          data: [{ yAxis: p.limit }, ...(scrub ? [{ xAxis: scrub, lineStyle: { color: '#9d7bff', type: 'solid' }, label: { formatter: 'scrub', color: '#9d7bff' } }] : [])],
        },
      },
      { name: 'Band low', type: 'line', data: lo, stack: 'band', showSymbol: false, lineStyle: { opacity: 0 }, tooltip: { show: false } },
      { name: 'Uncertainty', type: 'line', data: band, stack: 'band', showSymbol: false, lineStyle: { opacity: 0 }, areaStyle: { color: 'rgba(157,123,255,0.22)' }, tooltip: { show: false } },
      {
        name: 'Forecast',
        type: 'line',
        data: fc,
        showSymbol: false,
        lineStyle: { color: '#9d7bff', width: 2, type: 'dashed' },
        markPoint: cross
          ? { symbol: 'pin', symbolSize: 38, itemStyle: { color: '#ff4d6a' }, label: { fontSize: 9, formatter: 'breach' }, data: [{ coord: [cross.day, cross.mean], name: 'Predicted breach' }] }
          : undefined,
      },
      { name: 'Anomaly', type: 'scatter', data: s.anomalies.map((a) => [a.day, a.value]), symbolSize: 8, itemStyle: { color: '#ffb648', shadowBlur: 8, shadowColor: '#ffb648' } },
    ],
  };
}
