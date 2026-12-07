import * as h3 from 'h3-js';

export interface Flight {
  h: string;
  c: string | null;
  k: string | null;
  n: number | null;
  g: number | null;
  a: number | null;
  p: [number, number, number, number][];
  path?: [number, number][];
  ts?: number[];
  jumps?: number;
}

export interface GpsHex {
  h: string;
  n: number;
  b: number;
  p: number;
  i: number;
  m: number;
}

const R = 6371;
function distKm(a: [number, number], b: [number, number]) {
  const toR = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toR;
  const dLon = (b[0] - a[0]) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Builds trail arrays and drops physically impossible position jumps (> 0.6 km/s), counting them as spoofing indicators. */
export function prepFlights(f: Flight[]) {
  for (const x of f) {
    if (x.path) continue;
    const kept: [number, number, number, number][] = [];
    let jumps = 0;
    for (const q of x.p) {
      const last = kept[kept.length - 1];
      if (last) {
        const dt = Math.max(1, q[3] - last[3]);
        if (distKm([last[0], last[1]], [q[0], q[1]]) / dt > 0.6) {
          jumps++;
          continue;
        }
      }
      kept.push(q);
    }
    x.p = kept.length >= 2 ? kept : x.p;
    x.jumps = jumps;
    x.path = x.p.map((q) => [q[0], q[1]]);
    x.ts = x.p.map((q) => q[3]);
  }
  return f;
}

/** GPSJam methodology: % of aircraft reporting low navigation accuracy, minus one to suppress single-aircraft noise. */
export const jamScore = (h: GpsHex) => (h.n >= 3 ? Math.max(0, (100 * (h.b - 1)) / h.n) : null);

export const jamLevel = (s: number | null) => (s === null ? 'low-traffic' : s > 10 ? 'high' : s >= 2 ? 'medium' : 'low');

export const JAM_COLOR: Record<string, [number, number, number, number]> = {
  high: [255, 77, 106, 225],
  medium: [255, 182, 72, 185],
  low: [35, 229, 160, 60],
  'low-traffic': [120, 140, 170, 28],
};

export const ADSB_CATEGORY: Record<string, string> = {
  A0: 'No category info',
  A1: 'Light (< 15,500 lb)',
  A2: 'Small (15.5–75K lb)',
  A3: 'Large (75–300K lb)',
  A4: 'High-vortex large (B757)',
  A5: 'Heavy (> 300K lb)',
  A6: 'High performance',
  A7: 'Rotorcraft',
  B1: 'Glider',
  B6: 'UAV',
  C1: 'Surface emergency vehicle',
  C2: 'Surface service vehicle',
};

export const NACP_MEANING: Record<number, string> = {
  11: '< 3 m',
  10: '< 10 m',
  9: '< 30 m',
  8: '< 93 m (0.05 NM)',
  7: '< 185 m (0.1 NM)',
  6: '< 556 m (0.3 NM)',
  5: '< 926 m (0.5 NM)',
  4: '< 1.85 km (1 NM)',
  3: '< 3.7 km (2 NM)',
  2: '< 7.4 km (4 NM)',
  1: '< 18.5 km (10 NM)',
  0: 'Unknown',
};

export const REGIONS: { id: string; name: string; lat: [number, number]; lon: [number, number]; view: [number, number, number] }[] = [
  { id: 'baltic', name: 'Baltic & Kaliningrad', lat: [53, 61], lon: [13, 30], view: [21, 56, 4.6] },
  { id: 'blacksea', name: 'Black Sea & Türkiye', lat: [36, 47], lon: [26, 42], view: [33, 42, 4.6] },
  { id: 'levant', name: 'Eastern Med & Levant', lat: [27, 36.5], lon: [28, 38], view: [33, 31.5, 4.8] },
  { id: 'caucasus', name: 'Caucasus', lat: [38, 44], lon: [42, 50.5], view: [45, 41, 5] },
  { id: 'gulf', name: 'Iraq & the Gulf', lat: [22, 38], lon: [38, 58], view: [46, 31, 4.4] },
  { id: 'myanmar', name: 'Myanmar & Thailand', lat: [8, 26], lon: [92, 103], view: [98, 16, 4.6] },
];

export function regionOf(lat: number, lon: number) {
  return REGIONS.find((r) => lat >= r.lat[0] && lat <= r.lat[1] && lon >= r.lon[0] && lon <= r.lon[1]) ?? null;
}

export function flightsThroughHex(flights: Flight[], hex: string) {
  const res = h3.getResolution(hex);
  return flights.filter((f) => f.p.some((q) => h3.latLngToCell(q[1], q[0], res) === hex));
}
