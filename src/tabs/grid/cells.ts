// Shared pieces for the Grid Goes Dark scenarios: tower cells (OpenCelliD H3 res-5, scripts/ml/build-hexes.mjs) joined
// to FEMA NRI counties, a hash-seeded per-cell draw, and fast local distance maths.
import type { GbdtModel } from '@/ml/gbdt';
import { hashString } from '@/lib/rand';

export interface County {
  c: string;
  s: string;
  pop: number;
  bv: number;
  risk: number | null;
  rt: string;
  eal: number;
  sovi: number | null;
  resl: number | null;
  hrcn: number | null;
  wfir: number | null;
  erqk: number | null;
  cfld: number | null;
  trnd: number | null;
}

export interface TowerCell {
  h: string; // H3 res-5
  lat: number;
  lon: number;
  n: number; // cell towers in the cell
  g: 'GULF' | 'CA';
  f: string; // county FIPS
}

/** Cell with its static model features and a stable uniform draw (same cell, same luck, every run). */
export interface ScenarioCell extends TowerCell {
  county: County | undefined;
  towerLog: number;
  u: number;
}

export function prepCells(cells: TowerCell[], fema: Record<string, County>, region: TowerCell['g']): ScenarioCell[] {
  return cells
    .filter((c) => c.g === region)
    .map((c) => ({ ...c, county: fema[c.f], towerLog: Math.log(1 + c.n), u: (hashString(c.h) % 100000) / 100000 }));
}

const KM_LAT = 110.57;
/** Equirectangular distance in km: accurate to <1% over a few hundred km, ~20x cheaper than haversine. */
export function fastKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const kx = 111.32 * Math.cos(((lat1 + lat2) * Math.PI) / 360);
  const dx = (lon2 - lon1) * kx;
  const dy = (lat2 - lat1) * KM_LAT;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Initial bearing (deg) from point 1 to point 2. */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number) {
  const kx = Math.cos(((lat1 + lat2) * Math.PI) / 360);
  return ((Math.atan2((lon2 - lon1) * kx, lat2 - lat1) * 180) / Math.PI + 360) % 360;
}

/** Point `km` away from (lat, lon) along compass bearing `deg` (flat-earth, fine at these scales). */
export function offset(lat: number, lon: number, deg: number, km: number): [number, number] {
  const b = (deg * Math.PI) / 180;
  const dLat = (km * Math.cos(b)) / KM_LAT;
  const dLon = (km * Math.sin(b)) / (111.32 * Math.cos((lat * Math.PI) / 180));
  return [lon + dLon, lat + dLat];
}

export const compass = (deg: number) => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

/** Outcome curve sampled for the chart: share of the region's towers online and the StratoSignal demand index. */
export interface CurvePoint {
  h: number;
  online: number; // % of towers in the scenario region still on air
  surge: number; // StratoSignal sessions index (100 = normal day)
}

/** Rows the model needs are numbers in model order; this checks a model is present before scoring many cells. */
export const ready = (...m: (GbdtModel | null | undefined)[]) => m.every(Boolean);
