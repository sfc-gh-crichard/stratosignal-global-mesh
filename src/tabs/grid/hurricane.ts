// Hurricane scenario engine: a parametric storm (landfall, heading, category, forward speed, size) is swept across the
// Gulf/Southeast tower cells hour by hour; each cell's exposure becomes features for the Snowflake ML models
// HURRICANE_TOWER_OUTAGE (P offline) and HURRICANE_RESTORE_HOURS. Everything here is pure and runs once per settings
// change (~10 ms for ~3,800 cells); animation frames only compare cell failure/restore times against the clock.
import { predictVec, type GbdtModel } from '@/ml/gbdt';
import { offset, type ScenarioCell, type CurvePoint } from './cells';

/** A real-world approach path for one landfall. Headings are the approximate direction of motion at landfall. */
export interface Track {
  id: string;
  label: string;
  analog: string;
  heading: number;
}

export interface Landfall {
  id: 'miami' | 'tampa' | 'tallahassee' | 'neworleans' | 'houston';
  name: string;
  sub: string;
  lat: number;
  lon: number;
  /** Default approach heading (direction of motion, deg): the first track. */
  heading: number;
  /** The common historical paths into this landfall. Storms move west in the trades, turn north-northwest and recurve
   * northeast near 30°N (NHC climatology), so US landfalls run WNW through N to ENE; none come from the north. */
  tracks: Track[];
  note: string;
}

const L = (l: Omit<Landfall, 'heading'>): Landfall => ({ ...l, heading: l.tracks[0].heading });

export const LANDFALLS: Landfall[] = [
  L({ id: 'miami', name: 'Miami', sub: 'SE Florida', lat: 25.6, lon: -80.15, note: 'Atlantic storms cross the Bahamas into the most densely built coast in the US.', tracks: [
    { id: 'wnw', label: 'West-northwest', analog: 'Miami 1926', heading: 290 },
    { id: 'w', label: 'West', analog: 'Andrew 1992', heading: 270 },
    { id: 'n', label: 'North', analog: 'King 1950', heading: 0 },
  ] }),
  L({ id: 'tampa', name: 'Tampa Bay', sub: 'W Florida', lat: 27.75, lon: -82.75, note: 'Gulf storms recurving toward the peninsula; the shallow bay amplifies surge.', tracks: [
    { id: 'ene', label: 'East-northeast', analog: 'Milton 2024', heading: 65 },
    { id: 'ne', label: 'Northeast', analog: 'Tampa Bay 1921', heading: 45 },
    { id: 'nne', label: 'North-northeast', analog: 'Ian 2022', heading: 20 },
  ] }),
  L({ id: 'tallahassee', name: 'Big Bend', sub: 'Tallahassee', lat: 29.9, lon: -84.4, note: 'Northbound storms over the warm eastern Gulf drive far inland into Georgia.', tracks: [
    { id: 'nne', label: 'North-northeast', analog: 'Helene 2024', heading: 15 },
    { id: 'n', label: 'North', analog: 'Michael 2018', heading: 0 },
    { id: 'ne', label: 'Northeast', analog: 'Hermine 2016', heading: 45 },
  ] }),
  L({ id: 'neworleans', name: 'New Orleans', sub: 'SE Louisiana', lat: 29.2, lon: -90.1, note: 'Tracks across the delta that put New Orleans on the stronger right-front side.', tracks: [
    { id: 'n', label: 'North', analog: 'Katrina 2005', heading: 0 },
    { id: 'nw', label: 'Northwest', analog: 'Ida 2021', heading: 320 },
    { id: 'nne', label: 'North-northeast', analog: 'Zeta 2020', heading: 30 },
  ] }),
  L({ id: 'houston', name: 'Houston', sub: 'Galveston', lat: 29.25, lon: -94.85, note: 'Storms up Galveston Bay into the fourth-largest US metro.', tracks: [
    { id: 'nw', label: 'Northwest', analog: 'Ike 2008', heading: 315 },
    { id: 'nnw', label: 'North-northwest', analog: 'Rita 2005', heading: 335 },
    { id: 'n', label: 'North', analog: 'Beryl 2024', heading: 5 },
  ] }),
];

/** Max fine-tune either side of a track, deg. */
export const TRACK_NUDGE = 45;
/** Bend at 100%: the heading turns this many degrees per km travelled (90° over the 900 km inland leg). */
const BEND_DEG_PER_KM = 0.1;
export const BEND_MAX = 100;

const angDiff = (a: number, b: number) => ((a - b + 540) % 360) - 180;

/** The preset track the params use, and the fine-tune offset from it. */
export function trackFor(lf: Landfall, p: Pick<HurricaneParams, 'track' | 'heading'>): { track: Track; nudge: number } {
  let best = lf.tracks.find((t) => t.id === p.track);
  if (!best) {
    best = lf.tracks[0];
    for (const t of lf.tracks) if (Math.abs(angDiff(p.heading, t.heading)) < Math.abs(angDiff(p.heading, best.heading))) best = t;
  }
  return { track: best, nudge: Math.round(angDiff(p.heading, best.heading)) };
}

export const withNudge = (t: Track, nudge: number) => (t.heading + Math.max(-TRACK_NUDGE, Math.min(TRACK_NUDGE, nudge)) + 360) % 360;

export interface HurricaneParams {
  landfall: Landfall['id'];
  /** Track preset id within the landfall; heading is that track's heading plus a small fine-tune. */
  track: string;
  heading: number; // deg, direction of motion at landfall
  /** Curvature, -100..100 %: positive bends right of motion (clockwise, the classic recurve), negative bends left. */
  bend?: number;
  category: number; // 1-5 at landfall
  fwdMph: number;
  r34Mi: number; // radius of tropical-storm-force winds
  backupH: number; // cell-site backup power
}

export const CATEGORY_MPH = [0, 85, 103, 120, 143, 165];
const KM_PER_MI = 1.609;
const BEFORE_KM = 650; // track starts this far offshore
const AFTER_KM = 900;
const STEP_H = 1;
/** Hours shown after landfall so backup batteries run out and restoration plays out. */
const TAIL_H = 168;

export interface HurricaneCell {
  c: ScenarioCell;
  peak: number;
  hHur: number;
  hTrop: number;
  p: number; // P(offline), Snowflake ML
  offline: boolean; // drawn from p with the cell's stable draw
  failH: number; // hour it goes off air (Infinity if it stays up)
  restoreH: number; // hours to restore once off air (Snowflake ML)
  row: Record<string, number>;
}

export interface HurricaneSim {
  params: HurricaneParams;
  track: [number, number][]; // hourly eye positions [lon, lat]
  vmax: number[]; // hourly max sustained wind (mph)
  rmwKm: number[];
  r34Km: number;
  landfallH: number;
  trackH: number; // hours until the track ends inland
  totalH: number;
  cells: HurricaneCell[];
  curve: CurvePoint[];
  towersTotal: number;
  expectedOffline: number; // sum p * towers
  peakOfflineTowers: number;
}

/** Direction of motion where the track enters (offshore start) and exits (inland end), given the bend. */
export const entryHeading = (p: Pick<HurricaneParams, 'heading' | 'bend'>) => (((p.heading - ((p.bend ?? 0) / 100) * BEND_DEG_PER_KM * BEFORE_KM) % 360) + 360) % 360;
export const exitHeading = (p: Pick<HurricaneParams, 'heading' | 'bend'>) => (((p.heading + ((p.bend ?? 0) / 100) * BEND_DEG_PER_KM * AFTER_KM) % 360) + 360) % 360;

/** Storm track and intensity only: cheap enough to redraw on every slider tick while dragging. The track is a circular
 * arc through landfall, tangent to `heading` there; `bend` sets its curvature (0 = straight line). */
export function stormTrack(p: HurricaneParams) {
  const lf = LANDFALLS.find((l) => l.id === p.landfall) ?? LANDFALLS[0];
  const kmh = p.fwdMph * KM_PER_MI;
  const landfallH = Math.round(BEFORE_KM / kmh);
  const hours = Math.round((BEFORE_KM + AFTER_KM) / kmh);
  const track: [number, number][] = [];
  const xy: [number, number][] = []; // km east / north of landfall
  const hdg: number[] = []; // direction of motion, deg
  const vmax: number[] = [];
  const rmwKm: number[] = [];
  const v0 = CATEGORY_MPH[Math.round(p.category)];
  const rmw0 = 52 - 6 * p.category; // stronger storms have tighter cores
  const th0 = (p.heading * Math.PI) / 180;
  const k = (((p.bend ?? 0) / 100) * BEND_DEG_PER_KM * Math.PI) / 180; // rad per km
  const kx = 111.32 * Math.cos((lf.lat * Math.PI) / 180);
  for (let h = 0; h <= hours; h++) {
    const s = (h - landfallH) * kmh; // km past landfall along the track
    const th = th0 + k * s;
    const x = Math.abs(k) < 1e-9 ? s * Math.sin(th0) : (Math.cos(th0) - Math.cos(th)) / k;
    const y = Math.abs(k) < 1e-9 ? s * Math.cos(th0) : (Math.sin(th) - Math.sin(th0)) / k;
    xy.push([x, y]);
    hdg.push(((((th * 180) / Math.PI) % 360) + 360) % 360);
    track.push([lf.lon + x / kx, lf.lat + y / 110.57]);
    // Kaplan & DeMaria (1995) inland decay: V(t) = Vb + (V0 - Vb) e^(-a t), Vb ~ 31 mph, a ~ 0.095 / h.
    const tl = Math.max(0, h - landfallH);
    vmax.push(tl === 0 ? v0 : 31 + (v0 - 31) * Math.exp(-0.095 * tl));
    rmwKm.push(rmw0 * (1 + 0.025 * tl));
  }
  return { lf, track, xy, hdg, vmax, rmwKm, landfallH, hours, r34Km: p.r34Mi * KM_PER_MI };
}

/** Sustained wind (mph) at distance r from the eye: modified Rankine vortex fitted to RMW and R34, plus motion asymmetry. */
function windAt(rKm: number, vmax: number, rmw: number, xExp: number, rightness: number, fwdMph: number) {
  const sym = rKm < rmw ? vmax * (rKm / rmw) : vmax * Math.exp(xExp * Math.log(rmw / rKm));
  // Over land: surface friction ~0.9; right of motion adds half the forward speed.
  return Math.max(0, sym * 0.9 + 0.5 * fwdMph * rightness * Math.min(1, sym / 39));
}

export function simulateHurricane(p: HurricaneParams, cells: ScenarioCell[], outage: GbdtModel, restore: GbdtModel): HurricaneSim {
  const st = stormTrack(p);
  const n = st.track.length;
  // Outer-vortex decay exponent, fixed per hour.
  const xExp = st.vmax.map((v, h) => Math.log(Math.max(1.01, v / 39)) / Math.log(Math.max(1.5, st.r34Km / st.rmwKm[h])));
  // The eye moves along a (possibly curved) track: for each cell, visit the hours with the eye within reach, using the
  // local direction of motion for the right-side asymmetry. Cells outside the track's padded bounding box are skipped.
  const kx = 111.32 * Math.cos((st.lf.lat * Math.PI) / 180);
  const reach = st.r34Km * 1.7;
  const reach2 = reach * reach;
  const ux = st.hdg.map((d) => Math.sin((d * Math.PI) / 180));
  const uy = st.hdg.map((d) => Math.cos((d * Math.PI) / 180));
  let bx0 = Infinity;
  let bx1 = -Infinity;
  let by0 = Infinity;
  let by1 = -Infinity;
  for (const [tx, ty] of st.xy) {
    bx0 = Math.min(bx0, tx - reach);
    bx1 = Math.max(bx1, tx + reach);
    by0 = Math.min(by0, ty - reach);
    by1 = Math.max(by1, ty + reach);
  }
  const out: HurricaneCell[] = [];
  const x = new Float64Array(8);
  for (const c of cells) {
    const ex = (c.lon - st.lf.lon) * kx;
    const ey = (c.lat - st.lf.lat) * 110.57;
    let peak = 0;
    let peakH = 0;
    let hTrop = 0;
    let hHur = 0;
    let tropOn = -1;
    if (ex >= bx0 && ex <= bx1 && ey >= by0 && ey <= by1) {
      for (let h = 0; h < n; h += STEP_H) {
        const dx = ex - st.xy[h][0];
        const dy = ey - st.xy[h][1];
        const d2 = dx * dx + dy * dy;
        if (d2 > reach2) continue;
        const r = Math.max(1, Math.sqrt(d2));
        const cross = dx * uy[h] - dy * ux[h]; // positive = right of motion
        const v = windAt(r, st.vmax[h], st.rmwKm[h], xExp[h], cross / r, p.fwdMph);
        if (v > peak) {
          peak = v;
          peakH = h;
        }
        if (v >= 39) {
          hTrop += STEP_H;
          if (tropOn < 0) tropOn = h;
        }
        if (v >= 74) hHur += STEP_H;
      }
    }
    const cty = c.county;
    const row = {
      PEAK_WIND_MPH: Math.min(220, Math.round(peak * 10) / 10),
      HOURS_HURRICANE: Math.min(72, hHur),
      HOURS_TROPICAL: Math.min(120, hTrop),
      CFLD_RISK: cty?.cfld ?? 0,
      HRCN_RISK: cty?.hrcn ?? 0,
      RESILIENCE: cty?.resl ?? 50,
      TOWER_LOG: Math.min(11, Math.round(c.towerLog * 1e4) / 1e4),
      BACKUP_HOURS: p.backupH,
    };
    x[0] = Math.fround(row.PEAK_WIND_MPH);
    x[1] = Math.fround(row.HOURS_HURRICANE);
    x[2] = Math.fround(row.HOURS_TROPICAL);
    x[3] = Math.fround(row.CFLD_RISK);
    x[4] = Math.fround(row.HRCN_RISK);
    x[5] = Math.fround(row.RESILIENCE);
    x[6] = Math.fround(row.TOWER_LOG);
    x[7] = Math.fround(row.BACKUP_HOURS);
    // Cells that never see tropical-storm winds keep their power and stay up; skip scoring them.
    const pOff = peak < 30 ? 0 : predictVec(outage, x);
    const offline = c.u < pOff;
    // Structural damage happens at peak wind; otherwise the site dies when backup power runs out after the grid drops.
    const failH = !offline ? Infinity : peak >= 115 || tropOn < 0 ? peakH : Math.min(tropOn + p.backupH, peakH + p.backupH);
    const restoreH = offline ? Math.max(2, predictVec(restore, x)) : 0;
    out.push({ c, peak, hHur, hTrop, p: pOff, offline, failH, restoreH, row });
  }

  const totalH = st.landfallH + TAIL_H;
  // Share is of the towers in the storm's path (cells that see tropical-storm-force winds), not the whole region.
  const towersTotal = out.reduce((s, k) => s + (k.peak >= 39 ? k.c.n : 0), 0) || 1;
  const curve: CurvePoint[] = [];
  let peakOfflineTowers = 0;
  const down = out.filter((k) => k.offline);
  for (let h = 0; h <= totalH; h += 3) {
    let off = 0;
    for (const k of down) if (h >= k.failH && h < k.failH + k.restoreH) off += k.c.n;
    peakOfflineTowers = Math.max(peakOfflineTowers, off);
    const online = 100 - (100 * off) / towersTotal;
    curve.push({ h, online: Math.round(online * 10) / 10, surge: Math.round(100 + (100 - online) * 9.5) });
  }
  return {
    params: p,
    track: st.track,
    vmax: st.vmax,
    rmwKm: st.rmwKm,
    r34Km: st.r34Km,
    landfallH: st.landfallH,
    trackH: n - 1,
    totalH,
    cells: out,
    curve,
    towersTotal,
    expectedOffline: out.reduce((s, k) => s + k.p * k.c.n, 0),
    peakOfflineTowers,
  };
}

/** Playback clock (0..100) -> scenario hour: 60% of the playback follows the storm's passage, 40% the restoration. */
export const hurricaneHour = (t: number, s: { trackH: number; totalH: number }) => (t < 60 ? (t / 60) * s.trackH : s.trackH + ((t - 60) / 40) * (s.totalH - s.trackH));

/** Cone of uncertainty around the track: widens ~ 1.8 km per forecast hour, the NHC cone's typical growth. Follows the
 * local direction of motion, so it bends with the track. */
export function cone(track: [number, number][], hdg: number[], fromH: number): [number, number][] {
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let h = fromH; h < track.length; h += 2) {
    const w = 25 + (h - fromH) * 1.8;
    const [lon, lat] = track[h];
    left.push(offset(lat, lon, hdg[h] - 90, w));
    right.push(offset(lat, lon, hdg[h] + 90, w));
  }
  return [...left, ...right.reverse()];
}

/** People in counties whose towers are off air, apportioned by the share of each county's towers that are down. */
export function peopleAffected(cells: { c: ScenarioCell; down: boolean }[]) {
  const by = new Map<string, { pop: number; n: number; off: number }>();
  for (const { c, down } of cells) {
    const e = by.get(c.f) ?? { pop: c.county?.pop ?? 0, n: 0, off: 0 };
    e.n += c.n;
    if (down) e.off += c.n;
    by.set(c.f, e);
  }
  let people = 0;
  for (const e of by.values()) people += e.n ? (e.pop * e.off) / e.n : 0;
  return people;
}
