import * as THREE from 'three';
import * as satjs from 'satellite.js';
import * as h3 from 'h3-js';
import * as topo from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { eciToScene, footprintAngle, latLonToVec3 } from '@/lib/geo';
import { loadJson } from '@/lib/data';
import { mulberry32 } from '@/lib/rand';
import { gmstAt, satHealth, type StratoSignalData, type Link, type Sat, type SatState } from '@/engines/orbits';
import { jamScore, type GpsHex } from '@/data/adsb';
import { BASE_MIX, HOTSPOTS, OBSERVATORIES, RESTRICTED, RF_ZONES, TELEPORTS, type ServiceKind, type Site } from '@/tabs/beams/data';

const D = Math.PI / 180;
export const BEAMS_PER_SAT = 48;
/** A beam is switched off when another satellite's nadir is closer to it than its own, by more than this margin (deg). Calibrated to ~32% blanked on real orbits. */
export const BLANK_MARGIN_DEG = 2.5;
const FOOT = footprintAngle(780);
const COS_FOOT = Math.cos(FOOT);
const EARTH_RATE = 7.2921159e-5; // rad/s

// ---------------------------------------------------------------------------
// Antenna layout: 3 Main Mission Antenna panels × 16 beams, four tiers (3/9/15/21). Beams 16/32/48 are the innermost tier.
// ---------------------------------------------------------------------------
export type Tier = 1 | 2 | 3 | 4;
export interface BeamDef {
  id: number;
  panel: number;
  tier: Tier;
  ring: number; // deg from nadir (Earth central angle)
  az: number; // deg from the velocity vector
  rad: number; // footprint radius (deg), cross-radial
  stretch: number; // radial elongation toward the horizon
  ct: number;
  st: number;
  cp: number;
  sp: number;
  cosBlank: number;
  travel: [number, number];
}

const TIER_DEF: Record<Tier, { k: number; ring: number; rad: number; stretch: number }> = {
  4: { k: 7, ring: 17, rad: 3.25, stretch: 1.32 },
  3: { k: 5, ring: 12, rad: 2.95, stretch: 1.14 },
  2: { k: 3, ring: 7, rad: 2.7, stretch: 1.04 },
  1: { k: 1, ring: 2.6, rad: 2.85, stretch: 1 },
};

export const BEAM_LAYOUT: BeamDef[] = (() => {
  const out: BeamDef[] = [];
  for (let p = 0; p < 3; p++) {
    let local = 0;
    for (const tier of [4, 3, 2, 1] as Tier[]) {
      const T = TIER_DEF[tier];
      for (let j = 0; j < T.k; j++) {
        const az = p * 120 + ((j + 0.5) * 120) / T.k;
        const th = T.ring * D;
        const ph = az * D;
        // local travel direction in the beam's (radial, tangential) basis, using n=(0,0,1), a=(1,0,0), c=(0,1,0)
        const u = new THREE.Vector3(Math.cos(ph), Math.sin(ph), 0);
        const n = new THREE.Vector3(0, 0, 1);
        const v = n.clone().multiplyScalar(Math.cos(th)).addScaledVector(u, Math.sin(th));
        const er = n.clone().multiplyScalar(-Math.sin(th)).addScaledVector(u, Math.cos(th));
        const et = new THREE.Vector3().crossVectors(v, er);
        out.push({
          id: p * 16 + local + 1,
          panel: p,
          tier,
          ring: T.ring,
          az,
          rad: T.rad,
          stretch: T.stretch,
          ct: Math.cos(th),
          st: Math.sin(th),
          cp: Math.cos(ph),
          sp: Math.sin(ph),
          cosBlank: Math.cos(Math.max(0, T.ring - BLANK_MARGIN_DEG) * D),
          travel: [er.x, et.x],
        });
        local++;
      }
    }
  }
  return out;
})();

export const TIER_COLOR: Record<Tier, string> = { 1: '#ffd36b', 2: '#23e5c8', 3: '#4cc9ff', 4: '#9d7bff' };

// ---------------------------------------------------------------------------
// Ground grids (0.5°): demand, land, restricted countries, GNSS jamming
// ---------------------------------------------------------------------------
const GW = 720;
const GH = 360;
export const gridIdx = (lat: number, lon: number) => {
  const r = Math.min(GH - 1, Math.max(0, Math.floor((90 - lat) * 2)));
  let c = Math.floor((lon + 180) * 2) % GW;
  if (c < 0) c += GW;
  return r * GW + c;
};

export interface RestrictedShape {
  name: string;
  status: 'banned' | 'permit';
  rings: [number, number][][]; // [lon, lat]
}

export interface BeamGrids {
  demand: Float32Array;
  land: Uint8Array;
  lights: Float32Array;
  country: Uint8Array; // 0 none, 1..N = RESTRICTED index + 1
  jam: Uint8Array; // 0 none, 1 medium, 2 high
  shapes: RestrictedShape[];
  embers: { lat: number; lon: number; score: number }[];
  towers: Map<string, number>;
}

function makeCanvas() {
  const c = document.createElement('canvas');
  c.width = GW;
  c.height = GH;
  return c.getContext('2d', { willReadFrequently: true })!;
}

function ringsOf(f: Feature): [number, number][][] {
  const g = f.geometry as Polygon | MultiPolygon | null;
  if (!g) return [];
  if (g.type === 'Polygon') return g.coordinates as [number, number][][];
  if (g.type === 'MultiPolygon') return (g.coordinates as [number, number][][][]).flat();
  return [];
}

function fillRings(ctx: CanvasRenderingContext2D, rings: [number, number][][]) {
  for (const off of [-GW, 0, GW]) {
    ctx.beginPath();
    for (const ring of rings) {
      let prev = ring[0][0];
      let shift = 0;
      ring.forEach(([lon0, lat], i) => {
        let lon = lon0 + shift;
        if (i > 0 && Math.abs(lon - prev) > 180) {
          shift += lon > prev ? -360 : 360;
          lon = lon0 + shift;
        }
        prev = lon;
        const x = (lon + 180) * 2 + off;
        const y = (90 - lat) * 2;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = src;
  });
}

let gridsPromise: Promise<BeamGrids> | null = null;
export function loadBeamGrids() {
  if (gridsPromise) return gridsPromise;
  gridsPromise = (async () => {
    const [world, hexes, ws, night] = await Promise.all([
      loadJson<Topology>('/data/geo/countries-50m.json'),
      loadJson<GpsHex[]>('/data/mkt/gps-hex.json'),
      loadJson<{ cells: { h: string; t: number }[] }>('/data/mkt/whitespace-r2.json'),
      loadImage('/textures/earth-night.jpg').catch(() => null),
    ]);
    const fc = topo.feature(world, world.objects.countries as GeometryCollection) as unknown as { features: Feature[] };
    const N = GW * GH;
    const ctx = makeCanvas();

    // land mask
    ctx.clearRect(0, 0, GW, GH);
    ctx.fillStyle = '#fff';
    for (const f of fc.features) fillRings(ctx, ringsOf(f));
    let px = ctx.getImageData(0, 0, GW, GH).data;
    const land = new Uint8Array(N);
    for (let i = 0; i < N; i++) land[i] = px[i * 4 + 3] > 110 ? 1 : 0;

    // restricted countries
    const country = new Uint8Array(N);
    const shapes: RestrictedShape[] = [];
    RESTRICTED.forEach((r, k) => {
      const f = fc.features.find((x) => (x.properties as { name?: string } | null)?.name === r.name);
      if (!f) return;
      const rings = ringsOf(f);
      shapes.push({ name: r.name, status: r.status, rings });
      ctx.clearRect(0, 0, GW, GH);
      fillRings(ctx, rings);
      px = ctx.getImageData(0, 0, GW, GH).data;
      for (let i = 0; i < N; i++) if (px[i * 4 + 3] > 127) country[i] = k + 1;
    });

    // city lights (NASA Black Marble) as a population proxy
    const lights = new Float32Array(N);
    if (night) {
      ctx.clearRect(0, 0, GW, GH);
      ctx.drawImage(night, 0, 0, GW, GH);
      px = ctx.getImageData(0, 0, GW, GH).data;
      for (let i = 0; i < N; i++) lights[i] = Math.min(1, ((px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 765) * 2.2);
    }

    // simulated demand
    const demand = new Float32Array(N);
    for (let i = 0; i < N; i++) demand[i] = land[i] ? 0.2 + 0.55 * Math.pow(lights[i], 0.6) : 0.155;
    for (const h0 of HOTSPOTS) {
      // widen to beam scale (~5° spacing) so a hotspot fills a few beams, not a sliver of one
      const h = { ...h0, sx: h0.sx * 1.5, sy: h0.sy * 1.5 };
      const r0 = Math.max(0, Math.floor((90 - (h.lat + h.sy * 3.5)) * 2));
      const r1 = Math.min(GH - 1, Math.ceil((90 - (h.lat - h.sy * 3.5)) * 2));
      const cw = Math.ceil(h.sx * 3.5 * 2);
      const cc = Math.floor((h.lon + 180) * 2);
      for (let r = r0; r <= r1; r++) {
        const lat = 90 - (r + 0.5) / 2;
        const dy = (lat - h.lat) / h.sy;
        for (let k = -cw; k <= cw; k++) {
          const c = (((cc + k) % GW) + GW) % GW;
          const dx = k / 2 / h.sx;
          demand[r * GW + c] += 1.15 * h.w * Math.exp(-0.5 * (dx * dx + dy * dy));
        }
      }
    }

    // real GNSS interference (Wingbits); dilated to beam scale (~2°) so a beam over a jammed area registers it
    const jam = new Uint8Array(N);
    const embers: BeamGrids['embers'] = [];
    for (const hx of hexes) {
      const s = jamScore(hx);
      if (s === null || s < 2) continue;
      const lvl = s > 10 ? 2 : 1;
      const [lat, lon] = h3.cellToLatLng(hx.h);
      embers.push({ lat, lon, score: s });
      const cl = Math.max(0.3, Math.cos((lat * Math.PI) / 180));
      for (let dr = -4; dr <= 4; dr++)
        for (let dc = -Math.ceil(4 / cl); dc <= Math.ceil(4 / cl); dc++) {
          if (dr * dr + (dc * cl) ** 2 > 16) continue;
          const i = gridIdx(lat + dr * 0.5, lon + dc * 0.5);
          if (jam[i] < lvl) jam[i] = lvl;
        }
    }

    const towers = new Map(ws.cells.map((c) => [c.h, c.t]));
    return { demand, land, lights, country, jam, shapes, embers, towers };
  })();
  return gridsPromise;
}

// ---------------------------------------------------------------------------
// Layers and colors
// ---------------------------------------------------------------------------
export type Layer = 'geometry' | 'traffic' | 'rf' | 'power' | 'backhaul' | 'borders';

type Stop = [number, string];
const rampCache = new Map<Stop[], { v: number; c: THREE.Color }[]>();
function ramp(stops: Stop[], v: number, out: THREE.Color) {
  let s = rampCache.get(stops);
  if (!s) {
    s = stops.map(([v, c]) => ({ v, c: new THREE.Color(c) }));
    rampCache.set(stops, s);
  }
  if (v <= s[0].v) return out.copy(s[0].c);
  for (let i = 1; i < s.length; i++) {
    if (v <= s[i].v) return out.copy(s[i - 1].c).lerp(s[i].c, (v - s[i - 1].v) / (s[i].v - s[i - 1].v));
  }
  return out.copy(s[s.length - 1].c);
}
export const OCC_STOPS: Stop[] = [
  [0, '#0b46a8'],
  [0.3, '#1fa2ff'],
  [0.55, '#23e5a0'],
  [0.75, '#ffd36b'],
  [0.9, '#ff8a4c'],
  [1, '#ff4d6a'],
];
export const SNR_STOPS: Stop[] = [
  [3, '#ff4d6a'],
  [7, '#ffb648'],
  [10.5, '#23e5a0'],
  [14, '#4cc9ff'],
];
const POWER_ECL: Stop[] = [
  [0.7, '#ff4d6a'],
  [0.82, '#ffb648'],
  [0.92, '#5b8cff'],
  [1, '#3d6bd8'],
];
const POWER_SUN: Stop[] = [
  [0.75, '#ffb648'],
  [1, '#ffd36b'],
];
export const HOP_COLORS = ['#23e5a0', '#23e5c8', '#4cc9ff', '#5b8cff', '#9d7bff', '#e07bff', '#ff5ec8'];
export const BORDER_COLOR = { banned: '#ff4d6a', permit: '#ffb648', straddle: '#ff5ec8', pnt: '#8fe3ff' };
export const EXHAUST = 0.9;
export const IDLE = 0.15;

const tmpC = new THREE.Color();
const BDMSS_TINT = new THREE.Color('#e07bff');

export interface BeamStats {
  t: number;
  total: number;
  active: number;
  blanked: number;
  blankedPolar: number;
  nearExhaust: number;
  idle: number;
  eclipse: number;
  interfered: number;
  banned: number;
  permit: number;
  straddle: number;
  pntJam: number;
  avgOcc: number;
  maxHops: number;
}

export interface EngineOpts {
  layer: Layer;
  ntnM: number; // StratoDirect devices (millions)
  rainSvalbard: boolean;
  forced: Set<number>; // beams forced on (un-blanked)
}

/** Live model of every beam. `geometry()` runs each frame; `refresh()` runs ~8×/s for blanking, metrics and colors. */
export class BeamEngine {
  data: StratoSignalData;
  grids: BeamGrids;
  sats: Sat[];
  S: number;
  B: number;
  satRow: Int16Array; // data.sats idx -> active row (or -1)
  ok: Uint8Array;
  n: Float32Array;
  a: Float32Array;
  c: Float32Array;
  h: Float32Array;
  normalsT = -Infinity;
  center: Float32Array;
  er: Float32Array;
  et: Float32Array;
  lat: Float32Array;
  lon: Float32Array;
  blanked: Uint8Array;
  occ: Float32Array;
  occBase: Float32Array;
  ntnK: Float32Array;
  snr: Float32Array;
  rf: Uint8Array; // 0 none, 1 jam, 2 bdmss, 3 ligado, 4 RAS intermod risk
  border: Uint8Array; // 0 none, 1 permit, 2 banned, 3 straddle
  jamB: Uint8Array;
  fault: Uint8Array;
  color: Float32Array;
  state: Float32Array; // blanked, alert, emphasis, tier
  eclipse: Uint8Array; // per row
  soc: Float32Array; // per row
  eclMin: Float32Array; // per row: minutes in eclipse (>=0) or minutes to next eclipse (<0)
  hops: Int8Array; // per row
  parent: Int16Array; // per row: next row toward a gateway (-1 = gateway itself)
  gw: Int8Array; // per row: TELEPORTS index the gateway lands at
  dod: Float32Array;
  stats: BeamStats;
  opts: EngineOpts = { layer: 'geometry', ntnM: 0, rainSvalbard: false, forced: new Set() };
  version = 0;
  private powerTick = 0;
  private powerT = -Infinity;

  constructor(data: StratoSignalData, grids: BeamGrids) {
    this.data = data;
    this.grids = grids;
    // 6 planes × 11 serving satellites; any extra satellite in a plane's shell is an in-plane spare with no beams
    const perPlane = new Map<number, number>();
    this.sats = data.sats
      .filter((s) => s.role === 'active' && s.plane !== null)
      .sort((x, y) => (x.plane! - y.plane!) * 100 + (x.slot ?? 0) - (y.slot ?? 0))
      .filter((s) => {
        const k = (perPlane.get(s.plane!) ?? 0) + 1;
        perPlane.set(s.plane!, k);
        return k <= 11;
      });
    this.S = this.sats.length;
    this.B = this.S * BEAMS_PER_SAT;
    this.satRow = new Int16Array(data.sats.length).fill(-1);
    this.sats.forEach((s, i) => (this.satRow[s.idx] = i));
    const S = this.S;
    const B = this.B;
    this.ok = new Uint8Array(S);
    this.n = new Float32Array(S * 3);
    this.a = new Float32Array(S * 3);
    this.c = new Float32Array(S * 3);
    this.h = new Float32Array(S * 3);
    this.center = new Float32Array(B * 3);
    this.er = new Float32Array(B * 3);
    this.et = new Float32Array(B * 3);
    this.lat = new Float32Array(B);
    this.lon = new Float32Array(B);
    this.blanked = new Uint8Array(B);
    this.occ = new Float32Array(B);
    this.occBase = new Float32Array(B);
    this.ntnK = new Float32Array(B);
    this.snr = new Float32Array(B);
    this.rf = new Uint8Array(B);
    this.border = new Uint8Array(B);
    this.jamB = new Uint8Array(B);
    this.fault = new Uint8Array(B);
    this.color = new Float32Array(B * 3);
    this.state = new Float32Array(B * 4);
    this.eclipse = new Uint8Array(S);
    this.soc = new Float32Array(S).fill(1);
    this.eclMin = new Float32Array(S);
    this.hops = new Int8Array(S);
    this.parent = new Int16Array(S);
    this.gw = new Int8Array(S);
    this.dod = new Float32Array(S);
    this.sats.forEach((s, i) => {
      const hh = satHealth(s);
      const r = mulberry32(s.norad * 31);
      this.dod[i] = 0.2 + r() * 0.05 + (hh.part === 'battery' ? 0.15 : 0);
      if (hh.part === 'mma') this.fault[i * BEAMS_PER_SAT + 30] = 1; // beam 31
    });
    for (let g = 0; g < B; g++) this.state[g * 4 + 3] = BEAM_LAYOUT[g % BEAMS_PER_SAT].tier;
    this.stats = this.emptyStats();
  }

  emptyStats(): BeamStats {
    return { t: 0, total: this.B, active: 0, blanked: 0, blankedPolar: 0, nearExhaust: 0, idle: 0, eclipse: 0, interfered: 0, banned: 0, permit: 0, straddle: 0, pntJam: 0, avgOcc: 0, maxHops: 0 };
  }

  rowOf(norad: number) {
    const s = this.data.byNorad.get(norad);
    return s ? this.satRow[s.idx] : -1;
  }

  private refreshNormals(t: number) {
    const d = new Date(t);
    const p = new THREE.Vector3();
    const v = new THREE.Vector3();
    this.sats.forEach((s, i) => {
      const pv = satjs.propagate(s.rec, d);
      if (!pv || !pv.position || !pv.velocity) return;
      eciToScene(pv.position, p);
      eciToScene(pv.velocity, v);
      const hn = p.cross(v).normalize();
      this.h[i * 3] = hn.x;
      this.h[i * 3 + 1] = hn.y;
      this.h[i * 3 + 2] = hn.z;
    });
    this.normalsT = t;
  }

  /** Beam centers and tangent frames in scene (ECI) coordinates. Cheap: runs every frame. */
  geometry(states: SatState[], t: number) {
    if (Math.abs(t - this.normalsT) > 8 * 60000) this.refreshNormals(t);
    const { n, a, c, h, center, er, et } = this;
    for (let i = 0; i < this.S; i++) {
      const st = states[this.sats[i].idx];
      this.ok[i] = st?.ok ? 1 : 0;
      if (!st?.ok) continue;
      const L = st.pos.length();
      const nx = st.pos.x / L;
      const ny = st.pos.y / L;
      const nz = st.pos.z / L;
      const hx = h[i * 3];
      const hy = h[i * 3 + 1];
      const hz = h[i * 3 + 2];
      // a = h × n (along-track), c = n × a
      let ax = hy * nz - hz * ny;
      let ay = hz * nx - hx * nz;
      let az = hx * ny - hy * nx;
      const al = Math.hypot(ax, ay, az) || 1;
      ax /= al;
      ay /= al;
      az /= al;
      const cx = ny * az - nz * ay;
      const cy = nz * ax - nx * az;
      const cz = nx * ay - ny * ax;
      n[i * 3] = nx;
      n[i * 3 + 1] = ny;
      n[i * 3 + 2] = nz;
      a[i * 3] = ax;
      a[i * 3 + 1] = ay;
      a[i * 3 + 2] = az;
      c[i * 3] = cx;
      c[i * 3 + 1] = cy;
      c[i * 3 + 2] = cz;
      for (let b = 0; b < BEAMS_PER_SAT; b++) {
        const L2 = BEAM_LAYOUT[b];
        const ux = ax * L2.cp + cx * L2.sp;
        const uy = ay * L2.cp + cy * L2.sp;
        const uz = az * L2.cp + cz * L2.sp;
        const g3 = (i * BEAMS_PER_SAT + b) * 3;
        const vx = nx * L2.ct + ux * L2.st;
        const vy = ny * L2.ct + uy * L2.st;
        const vz = nz * L2.ct + uz * L2.st;
        const rx = -nx * L2.st + ux * L2.ct;
        const ry = -ny * L2.st + uy * L2.ct;
        const rz = -nz * L2.st + uz * L2.ct;
        center[g3] = vx;
        center[g3 + 1] = vy;
        center[g3 + 2] = vz;
        er[g3] = rx;
        er[g3 + 1] = ry;
        er[g3 + 2] = rz;
        et[g3] = vy * rz - vz * ry;
        et[g3 + 1] = vz * rx - vx * rz;
        et[g3 + 2] = vx * ry - vy * rx;
      }
    }
  }

  /** Blanking, ground lookups, layer metrics, colors and KPIs. */
  refresh(t: number, links: Link[], sun: THREE.Vector3) {
    const { S, B, n, center, grids, opts } = this;
    const gmst = gmstAt(t);
    const cg = Math.cos(gmst);
    const sg = Math.sin(gmst);
    const utcH = (t / 3600000) % 24;

    // --- polar blanking. Only satellites within 34° of a beam's own nadir can be closer to that beam (17° ring + 17°).
    const COS_NEAR = Math.cos(34 * D);
    const near: number[][] = Array.from({ length: S }, () => []);
    for (let i = 0; i < S; i++)
      for (let j = i + 1; j < S; j++)
        if (this.ok[i] && this.ok[j] && n[i * 3] * n[j * 3] + n[i * 3 + 1] * n[j * 3 + 1] + n[i * 3 + 2] * n[j * 3 + 2] > COS_NEAR) {
          near[i].push(j);
          near[j].push(i);
        }
    let blanked = 0;
    let blankedPolar = 0;
    for (let g = 0; g < B; g++) {
      const i = (g / BEAMS_PER_SAT) | 0;
      const L = BEAM_LAYOUT[g % BEAMS_PER_SAT];
      let bl = 0;
      if (!this.ok[i]) bl = 1;
      else if (L.tier !== 1 && !opts.forced.has(g)) {
        const vx = center[g * 3];
        const vy = center[g * 3 + 1];
        const vz = center[g * 3 + 2];
        for (const j of near[i]) {
          if (vx * n[j * 3] + vy * n[j * 3 + 1] + vz * n[j * 3 + 2] > L.cosBlank) {
            bl = 1;
            break;
          }
        }
      }
      this.blanked[g] = bl;
      // Earth-fixed lat/lon
      const x = center[g * 3];
      const y = center[g * 3 + 1];
      const z = center[g * 3 + 2];
      const xl = x * cg - z * sg;
      const zl = x * sg + z * cg;
      this.lat[g] = Math.asin(Math.max(-1, Math.min(1, y))) / D;
      this.lon[g] = Math.atan2(-zl, xl) / D;
      if (bl) {
        blanked++;
        if (Math.abs(this.lat[g]) > 60) blankedPolar++;
      }
    }

    // --- power: eclipse and battery per satellite (cylindrical shadow, circular-orbit stepping). Slow-changing: ~2 Hz or after a time jump.
    const doPower = this.powerTick++ % 4 === 0 || Math.abs(t - this.powerT) > 60000;
    if (doPower) this.powerT = t;
    const w = (2 * Math.PI) / (100.3 * 60);
    const p = new THREE.Vector3();
    const axis = new THREE.Vector3();
    const inShadow = (q: THREE.Vector3) => {
      const d = q.dot(sun);
      return d < 0 && q.lengthSq() - d * d < 1;
    };
    for (let i = 0; i < S && doPower; i++) {
      if (!this.ok[i]) continue;
      const r = 1 + 780 / 6371;
      p.set(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]).multiplyScalar(r);
      axis.set(this.h[i * 3], this.h[i * 3 + 1], this.h[i * 3 + 2]);
      const now = inShadow(p);
      this.eclipse[i] = now ? 1 : 0;
      const step = 30;
      const q = new THREE.Vector3();
      if (now) {
        let back = 0;
        while (back < 40 * 60) {
          q.copy(p).applyAxisAngle(axis, -w * (back + step));
          if (!inShadow(q)) break;
          back += step;
        }
        this.eclMin[i] = back / 60;
        this.soc[i] = 1 - this.dod[i] * Math.min(1, back / 60 / 35.1);
      } else {
        let back = 0;
        while (back < 101 * 60) {
          q.copy(p).applyAxisAngle(axis, -w * (back + step));
          if (inShadow(q)) break;
          back += step;
        }
        let fwd = 0;
        while (fwd < 101 * 60) {
          q.copy(p).applyAxisAngle(axis, w * (fwd + step));
          if (inShadow(q)) break;
          fwd += step;
        }
        this.eclMin[i] = fwd >= 101 * 60 ? -999 : -fwd / 60;
        if (back >= 101 * 60) this.soc[i] = 1;
        else {
          let dur = 0;
          while (dur < 40 * 60) {
            q.copy(p).applyAxisAngle(axis, -w * (back + step + dur + step));
            if (!inShadow(q)) break;
            dur += step;
          }
          const exitSoc = 1 - this.dod[i] * Math.min(1, dur / 60 / 35.1);
          this.soc[i] = Math.min(1, exitSoc + 0.016 * (back / 60));
        }
      }
    }
    let eclipse = 0;
    for (let i = 0; i < S; i++) if (this.ok[i] && this.eclipse[i]) eclipse++;

    // --- backhaul: multi-source BFS from satellites that can see a teleport
    const tel = TELEPORTS.filter((x) => !x.dod && !(opts.rainSvalbard && x.id === 'svalbard'));
    const telV = tel.map((x) => {
      const v = latLonToVec3(x.lat, x.lon, 1);
      // Earth-local -> ECI scene
      return new THREE.Vector3(v.x * cg + v.z * sg, v.y, -v.x * sg + v.z * cg);
    });
    this.hops.fill(-1);
    this.parent.fill(-1);
    this.gw.fill(-1);
    const adj: number[][] = Array.from({ length: S }, () => []);
    for (const l of links) {
      const ra = this.satRow[l.a];
      const rb = this.satRow[l.b];
      if (ra < 0 || rb < 0) continue;
      adj[ra].push(rb);
      adj[rb].push(ra);
    }
    const queue: number[] = [];
    for (let i = 0; i < S; i++) {
      if (!this.ok[i]) continue;
      let best = -1;
      let bd = COS_FOOT;
      telV.forEach((tv, k) => {
        const d = tv.x * n[i * 3] + tv.y * n[i * 3 + 1] + tv.z * n[i * 3 + 2];
        if (d > bd) {
          bd = d;
          best = k;
        }
      });
      if (best >= 0) {
        this.hops[i] = 0;
        this.gw[i] = TELEPORTS.indexOf(tel[best]);
        queue.push(i);
      }
    }
    let maxHops = 0;
    for (let qi = 0; qi < queue.length; qi++) {
      const x = queue[qi];
      for (const y of adj[x]) {
        if (this.hops[y] !== -1) continue;
        this.hops[y] = this.hops[x] + 1;
        this.parent[y] = x;
        this.gw[y] = this.gw[x];
        if (this.hops[y] > maxHops) maxHops = this.hops[y];
        queue.push(y);
      }
    }

    // --- per-beam metrics and colors
    let active = 0;
    let nearExhaust = 0;
    let idle = 0;
    let interfered = 0;
    let banned = 0;
    let permit = 0;
    let straddle = 0;
    let pntJam = 0;
    let occSum = 0;
    const layer = opts.layer;
    const ntn = opts.ntnM / 5;
    for (let g = 0; g < B; g++) {
      const i = (g / BEAMS_PER_SAT) | 0;
      const L = BEAM_LAYOUT[g % BEAMS_PER_SAT];
      const lat = this.lat[g];
      const lon = this.lon[g];
      const gi = gridIdx(lat, lon);
      const localH = (utcH + lon / 15 + 48) % 24;
      const diurnal = 0.72 + 0.28 * Math.cos(((localH - 14) / 24) * 2 * Math.PI);
      const land = grids.land[gi];
      const noise = beamNoise(g, t);
      let base = grids.demand[gi] * diurnal * (0.92 + 0.16 * noise);
      // outer beams cover more area -> more demand
      const tierF = 0.85 + 0.1 * L.tier;
      base *= tierF;
      const k = land ? 0.55 * (0.35 + 0.65 * Math.sqrt(grids.lights[gi])) * tierF : 0;
      const occ = this.blanked[g] ? 0 : base + ntn * k;
      this.occBase[g] = this.blanked[g] ? 0 : base;
      this.ntnK[g] = this.blanked[g] ? 0 : k;
      this.occ[g] = occ;

      // RF
      let dB = 0;
      let flag = 0;
      for (const z of RF_ZONES) {
        const dx = wrapLon(lon - z.lon) / z.sx;
        const dy = (lat - z.lat) / z.sy;
        const k = z.dB * Math.exp(-0.5 * (dx * dx + dy * dy));
        if (k > 1.1 && k > dB) flag = z.id === 'ligado' ? 3 : 2;
        dB = Math.max(dB, k);
      }
      const jam = grids.jam[gi];
      this.jamB[g] = jam;
      if (jam) {
        dB += jam === 2 ? 3.2 : 1.4;
        flag = 1;
      }
      let ras = false;
      if (occ > 0.5)
        for (const o of OBSERVATORIES) {
          if (Math.abs(o.lat - lat) < L.rad * 1.3 && Math.abs(wrapLon(o.lon - lon)) * Math.cos(lat * D) < L.rad * 1.3) ras = true;
        }
      if (ras) flag = 4;
      const snr = 15.5 - (L.tier - 1) * 1.6 - dB - 1.6 * Math.min(1, occ) + (noise - 0.5) * 1.2;
      this.snr[g] = snr;
      this.rf[g] = this.blanked[g] ? 0 : flag;

      // borders: center + 6 edge samples
      let bstat = 0;
      if (!this.blanked[g]) {
        const cc = grids.country[gi];
        let inside = 0;
        let outside = 0;
        let worst = cc ? (RESTRICTED[cc - 1].status === 'banned' ? 2 : 1) : 0;
        const r = L.rad * 0.85;
        const cl = Math.max(0.2, Math.cos(lat * D));
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2;
          const si = gridIdx(lat + r * Math.sin(ang), lon + (r * Math.cos(ang)) / cl);
          const c2 = grids.country[si];
          if (c2) {
            inside++;
            const s2 = RESTRICTED[c2 - 1].status === 'banned' ? 2 : 1;
            if (s2 > worst) worst = s2;
          } else if (grids.land[si]) outside++; // a neighbor country's land, not open sea
        }
        bstat = worst;
        if (worst === 2 && inside > 0 && outside > 0) bstat = 3;
      }
      this.border[g] = bstat;

      if (!this.blanked[g]) {
        active++;
        occSum += occ;
        if (occ >= EXHAUST) nearExhaust++;
        if (occ < IDLE) idle++;
        if (flag === 1 || flag === 2 || flag === 3) interfered++;
        if (bstat === 2) banned++;
        if (bstat === 1) permit++;
        if (bstat === 3) straddle++;
        if (jam) pntJam++;
      }

      // color & state
      let alert = 0;
      let emph = 1;
      const fault = this.fault[g] === 1;
      switch (layer) {
        case 'geometry':
          tmpC.set(TIER_COLOR[L.tier]);
          emph = 0.85;
          break;
        case 'traffic':
          ramp(OCC_STOPS, occ, tmpC);
          if (occ >= EXHAUST) alert = 1;
          emph = 0.45 + 0.65 * Math.min(1, occ);
          break;
        case 'rf':
          ramp(SNR_STOPS, snr, tmpC);
          if (flag === 2) tmpC.lerp(BDMSS_TINT, 0.55);
          if (flag === 1) alert = jam === 2 ? 1 : 0.5;
          if (flag === 4) alert = 0.6;
          emph = flag ? 1.15 : 0.6;
          break;
        case 'power': {
          const sc = this.soc[i];
          if (this.eclipse[i]) ramp(POWER_ECL, sc, tmpC);
          else ramp(POWER_SUN, sc, tmpC);
          emph = this.eclipse[i] ? 0.75 : 0.9;
          break;
        }
        case 'backhaul': {
          const hp = this.hops[i];
          tmpC.set(hp < 0 ? '#ff4d6a' : HOP_COLORS[Math.min(HOP_COLORS.length - 1, hp)]);
          if (hp < 0) alert = 1;
          emph = 0.8;
          break;
        }
        case 'borders':
          if (bstat === 2) tmpC.set(BORDER_COLOR.banned);
          else if (bstat === 1) tmpC.set(BORDER_COLOR.permit);
          else if (bstat === 3) {
            tmpC.set(BORDER_COLOR.straddle);
            alert = 0.7;
          } else if (jam) tmpC.set(BORDER_COLOR.pnt);
          else tmpC.set('#2b3d63');
          emph = bstat || jam ? 1.1 : 0.35;
          break;
      }
      if (fault && (layer === 'power' || layer === 'traffic' || layer === 'geometry')) {
        tmpC.set('#ff4d6a');
        alert = 1;
        emph = 1.3;
      }
      this.color[g * 3] = tmpC.r;
      this.color[g * 3 + 1] = tmpC.g;
      this.color[g * 3 + 2] = tmpC.b;
      this.state[g * 4] = this.blanked[g];
      this.state[g * 4 + 1] = alert;
      this.state[g * 4 + 2] = emph;
    }

    this.stats = { t, total: B, active, blanked, blankedPolar, nearExhaust, idle, eclipse, interfered, banned, permit, straddle, pntJam, avgOcc: active ? occSum / active : 0, maxHops };
    this.version++;
  }

  /** Beams at or above the exhaustion threshold if `ntnM` million StratoDirect devices were added (current geometry and time). */
  exhaustAt(ntnM: number) {
    let n = 0;
    const k = ntnM / 5;
    for (let g = 0; g < this.B; g++) if (!this.blanked[g] && this.occBase[g] + k * this.ntnK[g] >= EXHAUST) n++;
    return n;
  }

  /** Satellites above the 8.2° mask from a scene-space ECI unit vector. */
  satsInView(p: THREE.Vector3) {
    let k = 0;
    for (let i = 0; i < this.S; i++) if (this.ok[i] && p.x * this.n[i * 3] + p.y * this.n[i * 3 + 1] + p.z * this.n[i * 3 + 2] > COS_FOOT) k++;
    return k;
  }

  /** Active beams whose footprint covers a scene-space ECI unit vector. */
  covering(p: THREE.Vector3) {
    const out: number[] = [];
    for (let i = 0; i < this.S; i++) {
      if (!this.ok[i]) continue;
      if (p.x * this.n[i * 3] + p.y * this.n[i * 3 + 1] + p.z * this.n[i * 3 + 2] < COS_FOOT - 0.01) continue;
      for (let b = 0; b < BEAMS_PER_SAT; b++) {
        const g = i * BEAMS_PER_SAT + b;
        if (this.blanked[g]) continue;
        const L = BEAM_LAYOUT[b];
        const ang = Math.acos(Math.min(1, p.x * this.center[g * 3] + p.y * this.center[g * 3 + 1] + p.z * this.center[g * 3 + 2])) / D;
        if (ang < L.rad * L.stretch * 1.05) out.push(g);
      }
    }
    return out;
  }

  /** Data-sats index path from a beam's satellite to the gateway satellite. */
  pathFrom(row: number) {
    const rows: number[] = [];
    let x = row;
    let guard = 0;
    while (x >= 0 && guard++ < 20) {
      rows.push(x);
      if (this.hops[x] <= 0) break;
      x = this.parent[x];
    }
    const ok = rows.length > 0 && this.hops[rows[rows.length - 1]] === 0;
    const teleport: Site | null = ok ? TELEPORTS[this.gw[rows[rows.length - 1]]] ?? null : null;
    return { rows, teleport, ok };
  }

  /** Best (serving) active beam for a scene-space ECI unit vector, or -1. */
  servingBeam(p: THREE.Vector3) {
    let best = -1;
    let bestR = 1.15;
    for (let i = 0; i < this.S; i++) {
      if (!this.ok[i]) continue;
      if (p.x * this.n[i * 3] + p.y * this.n[i * 3 + 1] + p.z * this.n[i * 3 + 2] < COS_FOOT - 0.01) continue;
      for (let b = 0; b < BEAMS_PER_SAT; b++) {
        const g = i * BEAMS_PER_SAT + b;
        if (this.blanked[g]) continue;
        const L = BEAM_LAYOUT[b];
        const d = p.x * this.center[g * 3] + p.y * this.center[g * 3 + 1] + p.z * this.center[g * 3 + 2];
        const ang = Math.acos(Math.min(1, d)) / D;
        const r = ang / (L.rad * (0.5 + 0.5 * L.stretch));
        if (r < bestR) {
          bestR = r;
          best = g;
        }
      }
    }
    return best;
  }

  /** Earth-fixed lat/lon -> scene ECI unit vector at sim time t. */
  toEci(lat: number, lon: number, t: number, out = new THREE.Vector3()) {
    const g = gmstAt(t);
    const v = latLonToVec3(lat, lon, 1);
    return out.set(v.x * Math.cos(g) + v.z * Math.sin(g), v.y, -v.x * Math.sin(g) + v.z * Math.cos(g));
  }

  /**
   * Predict beam and satellite handovers for a fixed ground point by advancing every satellite along its orbit (rotation about the
   * orbit normal) and the Earth about its axis. Returns seconds (sim) until the next beam change and the next satellite change.
   */
  predictHandovers(lat: number, lon: number, t: number) {
    const S = this.S;
    const P0 = this.toEci(lat, lon, t);
    const nF = new Float32Array(S * 3);
    const aF = new Float32Array(S * 3);
    const axis = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    const Y = new THREE.Vector3(0, 1, 0);
    const P = new THREE.Vector3();
    const rate = this.sats.map((s) => s.rec.no / 60);
    const evalAt = (dt: number) => {
      P.copy(P0).applyAxisAngle(Y, EARTH_RATE * dt);
      for (let i = 0; i < S; i++) {
        axis.set(this.h[i * 3], this.h[i * 3 + 1], this.h[i * 3 + 2]);
        tmp.set(this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]).applyAxisAngle(axis, rate[i] * dt);
        nF[i * 3] = tmp.x;
        nF[i * 3 + 1] = tmp.y;
        nF[i * 3 + 2] = tmp.z;
        tmp.set(this.a[i * 3], this.a[i * 3 + 1], this.a[i * 3 + 2]).applyAxisAngle(axis, rate[i] * dt);
        aF[i * 3] = tmp.x;
        aF[i * 3 + 1] = tmp.y;
        aF[i * 3 + 2] = tmp.z;
      }
      let best = -1;
      let bestR = 1.15;
      for (let i = 0; i < S; i++) {
        if (!this.ok[i]) continue;
        const nx = nF[i * 3];
        const ny = nF[i * 3 + 1];
        const nz = nF[i * 3 + 2];
        if (P.x * nx + P.y * ny + P.z * nz < COS_FOOT - 0.01) continue;
        const ax = aF[i * 3];
        const ay = aF[i * 3 + 1];
        const az = aF[i * 3 + 2];
        const cx = ny * az - nz * ay;
        const cy = nz * ax - nx * az;
        const cz = nx * ay - ny * ax;
        for (let b = 0; b < BEAMS_PER_SAT; b++) {
          const L = BEAM_LAYOUT[b];
          const vx = nx * L.ct + (ax * L.cp + cx * L.sp) * L.st;
          const vy = ny * L.ct + (ay * L.cp + cy * L.sp) * L.st;
          const vz = nz * L.ct + (az * L.cp + cz * L.sp) * L.st;
          const ang = Math.acos(Math.min(1, P.x * vx + P.y * vy + P.z * vz)) / D;
          const r = ang / (L.rad * (0.5 + 0.5 * L.stretch));
          if (r >= bestR) continue;
          // blanked?
          let bl = false;
          if (L.tier !== 1 && !this.opts.forced.has(i * BEAMS_PER_SAT + b))
            for (let j = 0; j < S; j++) {
              if (j === i || !this.ok[j]) continue;
              if (vx * nF[j * 3] + vy * nF[j * 3 + 1] + vz * nF[j * 3 + 2] > L.cosBlank) {
                bl = true;
                break;
              }
            }
          if (bl) continue;
          bestR = r;
          best = i * BEAMS_PER_SAT + b;
        }
      }
      return best;
    };
    const now = evalAt(0);
    let nextBeam: number | null = null;
    let nextBeamG = -1;
    let nextSat: number | null = null;
    let nextSatG = -1;
    const nowRow = now >= 0 ? (now / BEAMS_PER_SAT) | 0 : -1;
    for (let dt = 1; dt <= 900; dt += dt < 180 ? 1 : 5) {
      const g = evalAt(dt);
      if (nextBeam === null && g !== now) {
        nextBeam = dt;
        nextBeamG = g;
      }
      if (g >= 0 && ((g / BEAMS_PER_SAT) | 0) !== nowRow) {
        nextSat = dt;
        nextSatG = g;
        break;
      }
    }
    return { now, nextBeam, nextBeamG, nextSat, nextSatG };
  }
}

function wrapLon(d: number) {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

function hash01(x: number) {
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** Stable per-beam jitter that drifts slowly with time (0..1). Allocation-free: runs for every beam ~8×/s. */
function beamNoise(g: number, t: number) {
  const k = Math.floor(t / 120000);
  const a = hash01(g * 7919 + k * 104729);
  const b = hash01(g * 7919 + (k + 1) * 104729);
  const f = (t / 120000) % 1;
  return a + (b - a) * f;
}

/** Service mix at a point: blends hotspot mixes by their contribution plus the land/sea baseline. */
export function serviceMixAt(lat: number, lon: number, land: boolean, ntnShare: number) {
  const mix: Partial<Record<ServiceKind, number>> = {};
  const add = (m: Partial<Record<ServiceKind, number>>, w: number) => {
    for (const [k, v] of Object.entries(m) as [ServiceKind, number][]) mix[k] = (mix[k] ?? 0) + v * w;
  };
  add(BASE_MIX[land ? 'land' : 'sea'], 0.12);
  for (const h of HOTSPOTS) {
    const dx = wrapLon(lon - h.lon) / h.sx;
    const dy = (lat - h.lat) / h.sy;
    const w = h.w * Math.exp(-0.5 * (dx * dx + dy * dy));
    if (w > 0.01) add(h.mix, w);
  }
  if (ntnShare > 0 && land) mix.ntn = (mix.ntn ?? 0) + ntnShare;
  const sum = Object.values(mix).reduce((s, v) => s + (v ?? 0), 0) || 1;
  return (Object.entries(mix) as [ServiceKind, number][]).map(([k, v]) => ({ k, v: v / sum })).sort((x, y) => y.v - x.v);
}

export function nearestHotspot(lat: number, lon: number) {
  let best = HOTSPOTS[0];
  let bd = Infinity;
  for (const h of HOTSPOTS) {
    const d = ((lat - h.lat) / h.sy) ** 2 + (wrapLon(lon - h.lon) / h.sx) ** 2;
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  return bd < 9 ? best : null;
}

export function countryAt(grids: BeamGrids, lat: number, lon: number) {
  const c = grids.country[gridIdx(lat, lon)];
  return c ? RESTRICTED[c - 1] : null;
}

export function towersAt(grids: BeamGrids, lat: number, lon: number) {
  return grids.towers.get(h3.latLngToCell(lat, lon, 2)) ?? 0;
}

/** Next time (ms) a satellite's ground track passes within `radiusDeg` of a point. */
export function findPass(s: Sat, lat: number, lon: number, from: number, radiusDeg = 4, hours = 36) {
  let best: { t: number; d: number } | null = null;
  for (let dt = 0; dt < hours * 3600; dt += 20) {
    const tt = from + dt * 1000;
    const d = new Date(tt);
    const pv = satjs.propagate(s.rec, d);
    if (!pv || !pv.position) continue;
    const gd = satjs.eciToGeodetic(pv.position, satjs.gstime(d));
    const la = satjs.degreesLat(gd.latitude);
    const lo = satjs.degreesLong(gd.longitude);
    const dist = Math.hypot(la - lat, wrapLon(lo - lon) * Math.cos(lat * D));
    if (dist < radiusDeg) {
      if (!best || dist < best.d) best = { t: tt, d: dist };
    } else if (best) break;
  }
  return best?.t ?? null;
}

/**
 * Route coverage over one orbital period using real SGP4 positions. For each sample point along the route: share of minutes with at
 * least one satellite above the elevation mask, the longest gap, and whether the point is in a restricted country.
 */
export function routeCoverage(data: StratoSignalData, grids: BeamGrids, pts: [number, number][], mask: number, from: number) {
  const samples: [number, number][] = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [a, b] = [pts[k], pts[k + 1]];
    const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], wrapLon(b[1] - a[1])) / 2.5));
    for (let i = 0; i < n; i++) samples.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + (wrapLon(b[1] - a[1]) * i) / n]);
  }
  samples.push(pts[pts.length - 1]);
  const sats = data.sats.filter((s) => s.role === 'active');
  const steps = 100;
  const R = 6371;
  const obs = samples.map(([la, lo]) => {
    const v = { x: Math.cos(la * D) * Math.cos(lo * D), y: Math.cos(la * D) * Math.sin(lo * D), z: Math.sin(la * D) };
    return v;
  });
  const vis = samples.map(() => new Uint8Array(steps));
  const counts = samples.map(() => new Float32Array(steps));
  const sinMask = Math.sin(mask * D);
  for (let k = 0; k < steps; k++) {
    const d = new Date(from + k * 60000);
    const gm = satjs.gstime(d);
    const ecf: { x: number; y: number; z: number }[] = [];
    for (const s of sats) {
      const pv = satjs.propagate(s.rec, d);
      if (pv && pv.position) ecf.push(satjs.eciToEcf(pv.position, gm));
    }
    obs.forEach((o, i) => {
      let c = 0;
      for (const e of ecf) {
        const dx = e.x - o.x * R;
        const dy = e.y - o.y * R;
        const dz = e.z - o.z * R;
        const sinEl = (dx * o.x + dy * o.y + dz * o.z) / Math.hypot(dx, dy, dz);
        if (sinEl >= sinMask) c++;
      }
      counts[i][k] = c;
      vis[i][k] = c > 0 ? 1 : 0;
    });
  }
  const rows = samples.map(([la, lo], i) => {
    let up = 0;
    let gap = 0;
    let run = 0;
    let sum = 0;
    for (let k = 0; k < steps; k++) {
      sum += counts[i][k];
      if (vis[i][k]) {
        up++;
        run = 0;
      } else {
        run++;
        gap = Math.max(gap, run);
      }
    }
    const c = countryAt(grids, la, lo);
    return { lat: la, lon: lo, avail: up / steps, gap, avgSats: sum / steps, country: c };
  });
  const avail = rows.reduce((s, r) => s + r.avail, 0) / rows.length;
  const gap = Math.max(...rows.map((r) => r.gap));
  const blocked = rows.filter((r) => r.country?.status === 'banned').length / rows.length;
  return { rows, avail, gap, blocked, avgSats: rows.reduce((s, r) => s + r.avgSats, 0) / rows.length };
}

export const beamLabel = (g: number) => `Beam ${(g % BEAMS_PER_SAT) + 1}`;
export const beamTier = (g: number) => BEAM_LAYOUT[g % BEAMS_PER_SAT].tier;
