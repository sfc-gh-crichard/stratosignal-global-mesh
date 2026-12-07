import { useEffect, useState } from 'react';
import * as sat from 'satellite.js';
import type { OMMJsonObject, SatRec } from 'satellite.js';
import * as THREE from 'three';
import { eciToScene } from '@/lib/geo';
import { loadJson } from '@/lib/data';
import { rng } from '@/lib/rand';

export interface OrbitMeta {
  norad: number;
  name: string;
  intl: string;
  plane: number | null;
  slot: number | null;
  role: 'active' | 'spare';
  altKm: number;
  launched: number;
}

export interface Sat extends OrbitMeta {
  idx: number;
  rec: SatRec;
  omm: OMMJsonObject;
}

export interface StratoSignalData {
  sats: Sat[];
  byNorad: Map<number, Sat>;
  planeRaan: number[];
}

export const PLANE_COLORS = ['#4cc9ff', '#5b8cff', '#9d7bff', '#e07bff', '#23e5c8', '#ffd36b'];
export const MIN_ELEV_DEG = 8.2;

let stratosignalPromise: Promise<StratoSignalData> | null = null;
export function loadStratoSignal() {
  if (!stratosignalPromise) {
    stratosignalPromise = loadJson<{ omm: OMMJsonObject[]; meta: OrbitMeta[]; planeRaan: number[] }>('/data/orbits/stratosignal-next.json').then((d) => {
      const ommBy = new Map(d.omm.map((o) => [o.NORAD_CAT_ID as number, o]));
      const sats: Sat[] = d.meta.map((m, idx) => {
        const omm = ommBy.get(m.norad)!;
        return { ...m, idx, omm, rec: sat.json2satrec(omm) };
      });
      return { sats, byNorad: new Map(sats.map((s) => [s.norad, s])), planeRaan: d.planeRaan };
    });
  }
  return stratosignalPromise;
}

export function useStratoSignal() {
  const [data, setData] = useState<StratoSignalData | null>(null);
  useEffect(() => {
    let alive = true;
    loadStratoSignal().then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

export function makeSatrecs(list: OMMJsonObject[]) {
  return list.map((o) => ({ omm: o, rec: sat.json2satrec(o) }));
}

/** Simulation clock shared by 3D scenes. Mutated per frame; UI reads it on an interval. */
export const simClock = { t: Date.now(), speed: 20, paused: false };

export function useClockDisplay(hz = 4) {
  const [t, setT] = useState(simClock.t);
  useEffect(() => {
    const id = setInterval(() => setT(simClock.t), 1000 / hz);
    return () => clearInterval(id);
  }, [hz]);
  return t;
}

export interface SatState {
  pos: THREE.Vector3; // scene units (ECI, y-up)
  vel: number; // km/s
  lat: number;
  lon: number;
  alt: number;
  ok: boolean;
}

export function propagateInto(rec: SatRec, date: Date, gmst: number, out: SatState) {
  const pv = sat.propagate(rec, date);
  if (!pv || !pv.position) {
    out.ok = false;
    return out;
  }
  eciToScene(pv.position, out.pos);
  const v = pv.velocity;
  out.vel = Math.hypot(v.x, v.y, v.z);
  const gd = sat.eciToGeodetic(pv.position, gmst);
  out.lat = sat.degreesLat(gd.latitude);
  out.lon = sat.degreesLong(gd.longitude);
  out.alt = gd.height;
  out.ok = true;
  return out;
}

export const newState = (): SatState => ({ pos: new THREE.Vector3(), vel: 0, lat: 0, lon: 0, alt: 0, ok: false });

export const gmstAt = (ms: number) => sat.gstime(new Date(ms));

/** Sun direction in scene coords (ECI, y-up). */
export function sunDirection(ms: number, out = new THREE.Vector3()) {
  const s = sat.sunPos(sat.jday(new Date(ms)));
  return out.set(s.rsun.x, s.rsun.z, -s.rsun.y).normalize();
}

/** One-period orbit ring in ECI scene coordinates. */
export function orbitRing(rec: SatRec, ms: number, samples = 160) {
  const periodMin = (2 * Math.PI) / rec.no; // rec.no is rad/min
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= samples; i++) {
    const pv = sat.propagate(rec, new Date(ms + (i / samples) * periodMin * 60000));
    if (pv && pv.position) pts.push(eciToScene(pv.position));
  }
  return pts;
}

export interface Link {
  a: number;
  b: number;
  kind: 'in' | 'cross';
}

/** StratoSignal crosslinks: 2 in-plane (fore/aft) + up to 2 cross-plane to co-rotating neighbors. No links across the seam; cross-plane links drop near the poles. */
export function computeLinks(sats: Sat[], states: SatState[]): Link[] {
  const links: Link[] = [];
  const byPlane = new Map<number, Sat[]>();
  for (const s of sats) {
    if (s.role !== 'active' || s.plane === null) continue;
    if (!byPlane.has(s.plane)) byPlane.set(s.plane, []);
    byPlane.get(s.plane)!.push(s);
  }
  for (const list of byPlane.values()) {
    list.sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const b = list[(i + 1) % list.length];
      if (states[a.idx].ok && states[b.idx].ok) links.push({ a: a.idx, b: b.idx, kind: 'in' });
    }
  }
  for (let p = 1; p < 6; p++) {
    const A = byPlane.get(p) ?? [];
    const B = byPlane.get(p + 1) ?? [];
    for (const a of A) {
      const sa = states[a.idx];
      if (!sa.ok || Math.abs(sa.lat) > 68) continue;
      let best: Sat | null = null;
      let bd = Infinity;
      for (const b of B) {
        const sb = states[b.idx];
        if (!sb.ok || Math.abs(sb.lat) > 68) continue;
        const d = sa.pos.distanceToSquared(sb.pos);
        if (d < bd) {
          bd = d;
          best = b;
        }
      }
      if (best && Math.sqrt(bd) < 0.75) links.push({ a: a.idx, b: best.idx, kind: 'cross' });
    }
  }
  return links;
}

// ---------------------------------------------------------------------------
// Simulated satellite health (deterministic per NORAD id)
// ---------------------------------------------------------------------------
export type HealthStatus = 'nominal' | 'watch' | 'critical';
export interface SatHealth {
  score: number;
  status: HealthStatus;
  issue: string | null;
  part: string | null;
}

const ISSUES: { part: string; issue: string }[] = [
  { part: 'rw2', issue: 'Reaction wheel #2 friction torque trending up' },
  { part: 'battery', issue: 'Battery capacity fade beyond forecast' },
  { part: 'saL', issue: 'Port solar array string degradation' },
  { part: 'mma', issue: 'Main Mission Antenna element dropouts (beam 31)' },
  { part: 'xlAft', issue: 'Aft crosslink BER elevated' },
  { part: 'st1', issue: 'Star tracker #1 intermittent loss of lock' },
  { part: 'feeder1', issue: 'Feeder link gimbal current spikes' },
];

const healthCache = new Map<number, SatHealth>();
export function satHealth(s: Pick<Sat, 'norad' | 'launched' | 'role'>): SatHealth {
  const hit = healthCache.get(s.norad);
  if (hit) return hit;
  const r = rng(s.norad * 7919);
  const age = 2026 - s.launched;
  let score = 96 - age * 0.8 - r() * 6;
  let issue: string | null = null;
  let part: string | null = null;
  const roll = r();
  if (s.role === 'active' && roll < 0.06) {
    const i = ISSUES[Math.floor(r() * ISSUES.length)];
    score = 38 + r() * 12;
    issue = i.issue;
    part = i.part;
  } else if (roll < 0.17) {
    const i = ISSUES[Math.floor(r() * ISSUES.length)];
    score = 63 + r() * 10;
    issue = i.issue;
    part = i.part;
  }
  const h: SatHealth = { score: Math.round(score), status: score < 55 ? 'critical' : score < 76 ? 'watch' : 'nominal', issue, part };
  healthCache.set(s.norad, h);
  return h;
}

export const STATUS_COLOR: Record<HealthStatus, string> = { nominal: '#23e5a0', watch: '#ffb648', critical: '#ff4d6a' };

export const GROUND_STATIONS = [
  { id: 'tempe', name: 'Phoenix, Arizona', kind: 'Primary commercial gateway', lat: 33.4255, lon: -111.94, load: 0.71 },
  { id: 'leesburg', name: 'Leesburg, Virginia', kind: 'Satellite Network Operations Center', lat: 39.1157, lon: -77.5636, load: 0.42 },
  { id: 'fairbanks', name: 'Fairbanks, Alaska', kind: 'Gateway / TT&C', lat: 64.8378, lon: -147.7164, load: 0.38 },
  { id: 'svalbard', name: 'Svalbard, Norway', kind: 'Gateway / TT&C', lat: 78.2232, lon: 15.6469, load: 0.46 },
  { id: 'puntaarenas', name: 'Punta Arenas, Chile', kind: 'Gateway', lat: -53.1638, lon: -70.9171, load: 0.33 },
  { id: 'izhevsk', name: 'Izhevsk, Russia', kind: 'Regional gateway (in-country traffic)', lat: 56.8526, lon: 53.2045, load: 0.21 },
];
