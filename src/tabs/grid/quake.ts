// Earthquake scenario engine: a rupture (fault preset or clicked/USGS epicentre, magnitude, depth) shakes the
// California tower cells; aftershocks follow Omori timing and Gutenberg-Richter sizes along the rupture. Each cell's
// shaking becomes features for the Snowflake ML model QUAKE_TOWER_OUTAGE. Pure functions, run once per settings change.
import { predictVec, type GbdtModel } from '@/ml/gbdt';
import { mulberry32, gauss } from '@/lib/rand';
import { offset, type ScenarioCell, type CurvePoint } from './cells';

export interface Fault {
  id: 'sanandreas_sf' | 'hayward' | 'calaveras' | 'rodgers' | 'sanandreas_south';
  name: string;
  sub: string;
  lat: number;
  lon: number;
  strike: number; // deg
  defaultMag: number;
  note: string;
}

export const FAULTS: Fault[] = [
  { id: 'sanandreas_sf', name: 'San Andreas', sub: 'SF Peninsula', lat: 37.67, lon: -122.5, strike: 322, defaultMag: 7.4, note: 'The 1906 rupture started offshore of Daly City; a repeat would run the length of the Peninsula.' },
  { id: 'hayward', name: 'Hayward', sub: 'Oakland–Berkeley', lat: 37.8, lon: -122.19, strike: 323, defaultMag: 7.0, note: 'Runs under Berkeley, Oakland and Fremont; USGS rates it among the likeliest Bay Area faults to produce M6.7+.' },
  { id: 'calaveras', name: 'Calaveras', sub: 'San Jose', lat: 37.3, lon: -121.76, strike: 335, defaultMag: 6.8, note: 'East of San Jose; produced the 1984 M6.2 Morgan Hill quake.' },
  { id: 'rodgers', name: 'Rodgers Creek', sub: 'Santa Rosa–Napa', lat: 38.4, lon: -122.7, strike: 325, defaultMag: 6.9, note: 'Northern continuation of the Hayward system through Santa Rosa; the nearby West Napa fault gave the 2014 M6.0.' },
  { id: 'sanandreas_south', name: 'San Andreas', sub: 'Southern CA', lat: 34.35, lon: -117.6, strike: 295, defaultMag: 7.8, note: 'The ShakeOut M7.8 scenario: rupture from the Salton Sea toward Los Angeles along the mountain front.' },
];

export interface QuakeParams {
  lat: number;
  lon: number;
  strike: number;
  mag: number;
  depthKm: number;
  aftershocks: number;
  windowH: number;
  soil: number;
  backupH: number;
  label: string;
}

/** Bath's law + Gutenberg-Richter (b = 1): M>=3.5 aftershocks typically follow a mainshock of magnitude M. */
export const defaultAftershocks = (mag: number) => Math.round(Math.min(200, Math.max(3, 10 ** (mag - 1.2 - 3.5))));

/** Wells & Coppersmith (1994) strike-slip surface rupture length (km). */
export const ruptureKm = (mag: number) => 10 ** (-3.55 + 0.74 * mag);

/** Same shaking relation the training data used (scripts/ml/02_training_data.sql), without the random scatter. */
export function mmiAt(mag: number, rKm: number, depthKm: number, soil: number) {
  return Math.min(10, Math.max(1, 1.5 * mag - 2.6 * Math.log10(Math.sqrt(rKm * rKm + depthKm * depthKm)) + 0.6 + 1.5 * Math.log2(soil)));
}

export interface Shock {
  t: number; // hours after the mainshock (0 = mainshock)
  lat: number;
  lon: number;
  mag: number;
  depth: number;
}

export interface QuakeCell {
  c: ScenarioCell;
  mmi: number; // mainshock
  strong: number; // aftershocks reaching MMI >= 6 here (whole window)
  p: number;
  offline: boolean;
  failH: number;
  row: Record<string, number>;
}

export interface QuakeSim {
  params: QuakeParams;
  rupture: [[number, number], [number, number]];
  shocks: Shock[];
  cells: QuakeCell[];
  curve: CurvePoint[];
  totalH: number;
  towersTotal: number;
  expectedOffline: number;
}

/** Distance (km) from a point to the rupture segment, in a local flat frame. */
function distToSegment(lat: number, lon: number, a: [number, number], b: [number, number]) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ax = (a[0] - lon) * kx;
  const ay = (a[1] - lat) * 110.57;
  const bx = (b[0] - lon) * kx;
  const by = (b[1] - lat) * 110.57;
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

export function rupture(p: QuakeParams): [[number, number], [number, number]] {
  const half = ruptureKm(p.mag) / 2;
  return [offset(p.lat, p.lon, p.strike, half), offset(p.lat, p.lon, p.strike + 180, half)];
}

/** Aftershock sequence: Omori-Utsu timing (p = 1.1, c = 0.05 h), Gutenberg-Richter sizes from M3.5 to M-1, along the rupture. */
export function aftershocks(p: QuakeParams): Shock[] {
  const r = mulberry32(Math.round(p.lat * 1e4) * 31 + Math.round(p.lon * 1e4) * 17 + Math.round(p.mag * 100) + p.aftershocks * 7);
  const half = ruptureKm(p.mag) / 2;
  const P = 1.1;
  const C = 0.05;
  const a = C ** (1 - P);
  const bT = (p.windowH + C) ** (1 - P);
  const mMax = Math.max(3.6, p.mag - 1.0);
  const out: Shock[] = [];
  for (let i = 0; i < p.aftershocks; i++) {
    const t = (a - r() * (a - bT)) ** (1 / (1 - P)) - C;
    const mag = 3.5 - Math.log10(1 - r() * (1 - 10 ** -(mMax - 3.5)));
    const [lon0, lat0] = offset(p.lat, p.lon, p.strike, (r() * 2 - 1) * half * 1.1);
    const [lon, lat] = offset(lat0, lon0, p.strike + 90, gauss(r) * 3);
    out.push({ t, lat, lon, mag, depth: 4 + r() * 10 });
  }
  return out.sort((x, y) => x.t - y.t);
}

export function simulateQuake(p: QuakeParams, cells: ScenarioCell[], model: GbdtModel): QuakeSim {
  const rup = rupture(p);
  const shocks = aftershocks(p);
  const out: QuakeCell[] = [];
  const x = new Float64Array(8);
  const strongTimes: number[] = [];
  // Hypocentral distance at which each aftershock drops below MMI 6 (inverse of mmiAt), squared.
  const soilTerm = 1.5 * Math.log2(p.soil);
  const reach2 = shocks.map((s) => (10 ** ((1.5 * s.mag + 0.6 + soilTerm - 6) / 2.6)) ** 2);
  for (const c of cells) {
    const r = distToSegment(c.lat, c.lon, rup[0], rup[1]);
    const mmi = mmiAt(p.mag, r, p.depthKm, p.soil);
    strongTimes.length = 0;
    const kx = 111.32 * Math.cos((c.lat * Math.PI) / 180);
    for (let i = 0; i < shocks.length; i++) {
      const s = shocks[i];
      const dx = (s.lon - c.lon) * kx;
      const dy = (s.lat - c.lat) * 110.57;
      const d2 = dx * dx + dy * dy;
      if (d2 > reach2[i]) continue;
      if (mmiAt(s.mag, Math.sqrt(d2), s.depth, p.soil) >= 6) strongTimes.push(s.t);
    }
    const cty = c.county;
    const row = {
      MMI: Math.round(mmi * 100) / 100,
      MAGNITUDE: Math.round(p.mag * 100) / 100,
      STRONG_AFTERSHOCKS: Math.min(200, strongTimes.length),
      SOIL_AMP: Math.round(p.soil * 1000) / 1000,
      ERQK_RISK: cty?.erqk ?? 0,
      RESILIENCE: cty?.resl ?? 50,
      TOWER_LOG: Math.min(11, Math.round(c.towerLog * 1e4) / 1e4),
      BACKUP_HOURS: p.backupH,
    };
    x[0] = Math.fround(row.MMI);
    x[1] = Math.fround(row.MAGNITUDE);
    x[3] = Math.fround(row.SOIL_AMP);
    x[4] = Math.fround(row.ERQK_RISK);
    x[5] = Math.fround(row.RESILIENCE);
    x[6] = Math.fround(row.TOWER_LOG);
    x[7] = Math.fround(row.BACKUP_HOURS);
    let pOff = 0;
    let failH = Infinity;
    if (mmi >= 4 || strongTimes.length) {
      // Risk right after the mainshock, then re-scored as each strong aftershock lands: a cell can go down later.
      x[2] = 0;
      const p0 = predictVec(model, x);
      x[2] = Math.fround(row.STRONG_AFTERSHOCKS);
      pOff = predictVec(model, x);
      if (c.u < p0) failH = mmi >= 7.5 ? 0 : Math.min(p.backupH, p.windowH);
      else if (c.u < pOff) {
        // Risk rises with each strong aftershock: binary-search the one that tips this cell over.
        let lo = 1;
        let hi = strongTimes.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          x[2] = Math.fround(mid);
          if (c.u < predictVec(model, x)) hi = mid;
          else lo = mid + 1;
        }
        failH = strongTimes[lo - 1] ?? 0;
      }
    }
    out.push({ c, mmi, strong: strongTimes.length, p: pOff, offline: Number.isFinite(failH), failH, row });
  }
  const totalH = Math.max(p.windowH, p.backupH + 12);
  // Share is of the towers in cells that feel at least moderate shaking (MMI 5+), not all of California.
  const towersTotal = out.reduce((s, k) => s + (k.mmi >= 5 || k.strong ? k.c.n : 0), 0) || 1;
  const curve: CurvePoint[] = [];
  const stepH = totalH / 48;
  const down = out.filter((k) => k.offline);
  for (let i = 0; i <= 48; i++) {
    const h = i * stepH;
    let off = 0;
    for (const k of down) if (k.failH <= h) off += k.c.n;
    const online = 100 - (100 * off) / towersTotal;
    curve.push({ h: Math.round(h * 10) / 10, online: Math.round(online * 10) / 10, surge: Math.round(100 + (100 - online) * 9.5) });
  }
  return { params: p, rupture: rup, shocks, cells: out, curve, totalH, towersTotal, expectedOffline: out.reduce((s, k) => s + k.p * k.c.n, 0) };
}

/** Playback clock (0..100) <-> hours after the mainshock, eased so the dense early aftershocks get screen time. */
export const quakeHour = (t: number, totalH: number) => totalH * (t / 100) ** 2;
export const quakeTime = (h: number, totalH: number) => Math.sqrt(Math.max(0, h) / totalH) * 100;

export interface UsgsQuake {
  id: string;
  mag: number;
  place: string;
  time: number;
  lat: number;
  lon: number;
  depth: number;
  url: string;
}

let usgsCache: Promise<UsgsQuake[]> | null = null;
/** Real California earthquakes, last 30 days, M2.5+ (USGS FDSN event service; CORS-enabled, no key). */
export function loadUsgs(): Promise<UsgsQuake[]> {
  if (!usgsCache) {
    const start = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${start}&minlatitude=32&maxlatitude=42.2&minlongitude=-125&maxlongitude=-114&minmagnitude=2.5&orderby=time&limit=300`;
    usgsCache = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`USGS ${r.status}`);
        return r.json();
      })
      .then((j) =>
        (j.features as { id: string; properties: { mag: number; place: string; time: number; url: string }; geometry: { coordinates: [number, number, number] } }[]).map((f) => ({
          id: f.id,
          mag: f.properties.mag,
          place: f.properties.place,
          time: f.properties.time,
          lon: f.geometry.coordinates[0],
          lat: f.geometry.coordinates[1],
          depth: f.geometry.coordinates[2],
          url: f.properties.url,
        })),
      );
    usgsCache.catch(() => (usgsCache = null));
  }
  return usgsCache;
}
