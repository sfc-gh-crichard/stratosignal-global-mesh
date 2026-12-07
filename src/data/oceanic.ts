import { rng, gauss } from '@/lib/rand';
import type { Flight } from './adsb';

const ROUTES: { from: [number, number]; to: [number, number]; region: string; weight: number }[] = [
  // North Atlantic Tracks
  { from: [-73.78, 40.64], to: [-0.45, 51.47], region: 'North Atlantic', weight: 6 },
  { from: [-71.0, 42.36], to: [-6.27, 53.42], region: 'North Atlantic', weight: 3 },
  { from: [-79.6, 43.68], to: [8.57, 50.03], region: 'North Atlantic', weight: 4 },
  { from: [-77.46, 38.95], to: [2.55, 49.01], region: 'North Atlantic', weight: 4 },
  { from: [-87.9, 41.98], to: [4.76, 52.31], region: 'North Atlantic', weight: 3 },
  { from: [-74.17, 40.69], to: [-3.57, 40.47], region: 'North Atlantic', weight: 3 },
  { from: [-73.74, 45.47], to: [-0.45, 51.47], region: 'North Atlantic', weight: 3 },
  { from: [-80.29, 25.79], to: [-9.13, 38.78], region: 'North Atlantic', weight: 2 },
  // Pacific
  { from: [-118.4, 33.94], to: [140.39, 35.77], region: 'Pacific', weight: 4 },
  { from: [-122.38, 37.62], to: [113.92, 22.31], region: 'Pacific', weight: 3 },
  { from: [-122.3, 47.45], to: [126.45, 37.46], region: 'Pacific', weight: 3 },
  { from: [-118.4, 33.94], to: [151.18, -33.94], region: 'Pacific', weight: 3 },
  { from: [-157.92, 21.32], to: [174.79, -37.0], region: 'Pacific', weight: 2 },
  { from: [-122.38, 37.62], to: [103.99, 1.36], region: 'Pacific', weight: 2 },
  // Polar
  { from: [-73.78, 40.64], to: [113.92, 22.31], region: 'Polar', weight: 3 },
  { from: [-87.9, 41.98], to: [116.6, 40.08], region: 'Polar', weight: 3 },
  { from: [-123.18, 49.19], to: [77.1, 28.56], region: 'Polar', weight: 2 },
  { from: [55.36, 25.25], to: [-118.4, 33.94], region: 'Polar', weight: 3 },
  { from: [-149.99, 61.17], to: [139.78, 35.55], region: 'Polar', weight: 2 },
  // Southern & Indian Ocean
  { from: [151.18, -33.94], to: [-70.78, -33.39], region: 'Southern Ocean', weight: 2 },
  { from: [28.24, -26.14], to: [115.97, -31.94], region: 'Indian Ocean', weight: 2 },
  { from: [-46.47, -23.43], to: [28.24, -26.14], region: 'South Atlantic', weight: 2 },
  { from: [55.36, 25.25], to: [115.97, -31.94], region: 'Indian Ocean', weight: 3 },
  { from: [103.99, 1.36], to: [28.24, -26.14], region: 'Indian Ocean', weight: 2 },
  { from: [55.36, 25.25], to: [-46.47, -23.43], region: 'South Atlantic', weight: 2 },
];

const D2R = Math.PI / 180;
function gcPoint(a: [number, number], b: [number, number], t: number): [number, number] {
  const [lon1, lat1] = [a[0] * D2R, a[1] * D2R];
  const [lon2, lat2] = [b[0] * D2R, b[1] * D2R];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2));
  const A = Math.sin((1 - t) * d) / Math.sin(d);
  const B = Math.sin(t * d) / Math.sin(d);
  const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
  const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
  const z = A * Math.sin(lat1) + B * Math.sin(lat2);
  return [Math.atan2(y, x) / D2R, Math.atan2(z, Math.sqrt(x * x + y * y)) / D2R];
}
function gcDistKm(a: [number, number], b: [number, number]) {
  const [lon1, lat1] = [a[0] * D2R, a[1] * D2R];
  const [lon2, lat2] = [b[0] * D2R, b[1] * D2R];
  return 6371 * 2 * Math.asin(Math.sqrt(Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2));
}

export interface SimFlight extends Flight {
  region: string;
}

const AIRLINES = ['UAL', 'BAW', 'DAL', 'AAL', 'DLH', 'AFR', 'KLM', 'JAL', 'ANA', 'QFA', 'UAE', 'CPA', 'SIA', 'ACA', 'KAL', 'QTR', 'ETD', 'SAA', 'LAN', 'NZM'];

let cache: SimFlight[] | null = null;
/** Simulated oceanic and polar traffic that only a space-based ADS-B network would see. */
export function oceanicFlights(window = 1260): SimFlight[] {
  if (cache) return cache;
  const r = rng('aerotrace-oceanic');
  const out: SimFlight[] = [];
  let id = 0;
  for (const route of ROUTES) {
    const dist = gcDistKm(route.from, route.to);
    const n = route.weight * 22;
    for (let i = 0; i < n; i++) {
      const start = 0.12 + r() * 0.76;
      const speedKmS = (850 + gauss(r) * 40) / 3600;
      const span = (speedKmS * window * 1.25) / dist;
      const off = gauss(r) * 0.9;
      const pts: [number, number, number, number][] = [];
      const steps = 22;
      for (let k = 0; k <= steps; k++) {
        const t = start + (span * k) / steps;
        const [lon, lat] = gcPoint(route.from, route.to, Math.min(0.99, t));
        pts.push([lon + off, lat + off * 0.5, 35000 + Math.round(gauss(r) * 1500), Math.round((window * 1.25 * k) / steps - window * 0.125)]);
      }
      out.push({
        h: `sim${(id++).toString(16).padStart(5, '0')}`,
        c: `${AIRLINES[Math.floor(r() * AIRLINES.length)]}${100 + Math.floor(r() * 899)}`,
        k: r() > 0.5 ? 'A5' : 'A3',
        n: 10,
        g: Math.round(speedKmS * 3600 * 0.54),
        a: 37000,
        p: pts,
        region: route.region,
      });
    }
  }
  cache = out;
  return out;
}

/** Interpolated [lon, lat, alt] at time t (seconds) or null if outside the flight's window. */
export function positionAt(f: Flight, t: number): [number, number, number] | null {
  const p = f.p;
  if (t < p[0][3] || t > p[p.length - 1][3]) return null;
  for (let i = 1; i < p.length; i++) {
    if (p[i][3] >= t) {
      const a = p[i - 1];
      const b = p[i];
      const k = (t - a[3]) / Math.max(1, b[3] - a[3]);
      let dLon = b[0] - a[0];
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      return [a[0] + dLon * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
  }
  return null;
}
