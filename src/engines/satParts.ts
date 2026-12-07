import { rng, gauss, clamp } from '@/lib/rand';
import { satHealth, type Sat } from '@/engines/orbits';

export type PartGroup = 'Power' | 'Payload' | 'Comms' | 'Attitude' | 'Propulsion' | 'Structure' | 'Hosted';

export interface PartDef {
  id: string;
  name: string;
  group: PartGroup;
  desc: string;
  metric: string;
  unit: string;
  start: number;
  limit: number;
  direction: 'up' | 'down';
  noise: number;
  internal?: boolean;
  apogeeLaunch?: string;
}

export const PARTS: PartDef[] = [
  { id: 'bus', name: 'Spacecraft bus', group: 'Structure', desc: 'EliteBus 1000 primary structure with thermal control and multi-layer insulation (~860 kg at launch).', metric: 'Panel temperature', unit: '°C', start: 21, limit: 45, direction: 'up', noise: 1.2 },
  { id: 'saL', name: 'Solar array — port wing', group: 'Power', desc: 'Deployable wing; with its twin it generates ~2 kW and spans 9.4 m tip to tip.', metric: 'String current', unit: 'A', start: 8.6, limit: 6.2, direction: 'down', noise: 0.08, apogeeLaunch: 'Apogee Launch (solar-cell unit) manufactures space solar cells and arrays' },
  { id: 'saR', name: 'Solar array — starboard wing', group: 'Power', desc: 'Deployable wing; tracks the Sun via its solar array drive assembly.', metric: 'String current', unit: 'A', start: 8.6, limit: 6.2, direction: 'down', noise: 0.08, apogeeLaunch: 'Apogee Launch (solar-cell unit) manufactures space solar cells and arrays' },
  { id: 'sada', name: 'Solar array drive assemblies', group: 'Power', desc: 'Rotate both wings to track the Sun every orbit.', metric: 'Motor current', unit: 'mA', start: 140, limit: 230, direction: 'up', noise: 4, apogeeLaunch: 'Apogee Launch (robotics unit) builds solar array drive assemblies' },
  { id: 'battery', name: 'Battery pack', group: 'Power', desc: 'Carries the spacecraft through ~35 minutes of eclipse on every ~100-minute orbit — ~5,200 cycles per year.', metric: 'Capacity', unit: '% BOL', start: 100, limit: 72, direction: 'down', noise: 0.25, internal: true },
  { id: 'mma', name: 'Main Mission Antenna', group: 'Payload', desc: 'Single 48-beam L-band phased array with regenerative on-board processing — the heart of the user service.', metric: 'Healthy elements', unit: '%', start: 100, limit: 92, direction: 'down', noise: 0.08 },
  { id: 'obc', name: 'Payload processor', group: 'Payload', desc: 'Routes traffic between beams, crosslinks and feeder links.', metric: 'SEU corrections', unit: '/day', start: 3, limit: 25, direction: 'up', noise: 1, internal: true },
  { id: 'feeder1', name: 'Feeder link antenna A', group: 'Comms', desc: 'Steerable Ka-band (20/30 GHz) link to ground gateways.', metric: 'Pointing error', unit: 'mdeg', start: 18, limit: 60, direction: 'up', noise: 1.5 },
  { id: 'feeder2', name: 'Feeder link antenna B', group: 'Comms', desc: 'Second steerable Ka-band feeder link for make-before-break gateway handover.', metric: 'Pointing error', unit: 'mdeg', start: 18, limit: 60, direction: 'up', noise: 1.5 },
  { id: 'xlFwd', name: 'Crosslink — fore (in-plane)', group: 'Comms', desc: '23 GHz inter-satellite link to the next satellite in the same plane.', metric: 'Link margin', unit: 'dB', start: 9.5, limit: 3, direction: 'down', noise: 0.25 },
  { id: 'xlAft', name: 'Crosslink — aft (in-plane)', group: 'Comms', desc: '23 GHz inter-satellite link to the previous satellite in the same plane.', metric: 'Link margin', unit: 'dB', start: 9.5, limit: 3, direction: 'down', noise: 0.25 },
  { id: 'xlPort', name: 'Crosslink — cross-plane (west)', group: 'Comms', desc: 'Steerable 23 GHz link to the neighboring plane; powers down near the poles.', metric: 'Link margin', unit: 'dB', start: 8.5, limit: 3, direction: 'down', noise: 0.3 },
  { id: 'xlStbd', name: 'Crosslink — cross-plane (east)', group: 'Comms', desc: 'Steerable 23 GHz link to the neighboring plane; none across the counter-rotating seam.', metric: 'Link margin', unit: 'dB', start: 8.5, limit: 3, direction: 'down', noise: 0.3 },
  { id: 'ttc', name: 'TT&C antennas', group: 'Comms', desc: 'Telemetry, tracking and command links to the operations center in Virginia.', metric: 'Command success', unit: '%', start: 99.9, limit: 97, direction: 'down', noise: 0.05 },
  { id: 'st1', name: 'Star tracker 1', group: 'Attitude', desc: 'Optical attitude sensor; fleet uses ~3 per spacecraft.', metric: 'Lock availability', unit: '%', start: 99.8, limit: 95, direction: 'down', noise: 0.12, apogeeLaunch: 'Apogee Launch builds star trackers' },
  { id: 'st2', name: 'Star tracker 2', group: 'Attitude', desc: 'Redundant optical attitude sensor.', metric: 'Lock availability', unit: '%', start: 99.8, limit: 95, direction: 'down', noise: 0.12, apogeeLaunch: 'Apogee Launch builds star trackers' },
  { id: 'rw1', name: 'Reaction wheel 1', group: 'Attitude', desc: 'Momentum wheel for 3-axis pointing; bearing wear shows up as rising friction torque.', metric: 'Friction torque', unit: 'mN·m', start: 2.1, limit: 4.2, direction: 'up', noise: 0.05, internal: true, apogeeLaunch: 'Apogee Launch builds reaction wheels' },
  { id: 'rw2', name: 'Reaction wheel 2', group: 'Attitude', desc: 'Momentum wheel for 3-axis pointing; bearing wear shows up as rising friction torque.', metric: 'Friction torque', unit: 'mN·m', start: 2.1, limit: 4.2, direction: 'up', noise: 0.05, internal: true, apogeeLaunch: 'Apogee Launch builds reaction wheels' },
  { id: 'rw3', name: 'Reaction wheel 3', group: 'Attitude', desc: 'Momentum wheel for 3-axis pointing.', metric: 'Friction torque', unit: 'mN·m', start: 2.1, limit: 4.2, direction: 'up', noise: 0.05, internal: true, apogeeLaunch: 'Apogee Launch builds reaction wheels' },
  { id: 'rw4', name: 'Reaction wheel 4 (spare)', group: 'Attitude', desc: 'Cold-redundant momentum wheel.', metric: 'Friction torque', unit: 'mN·m', start: 2.0, limit: 4.2, direction: 'up', noise: 0.04, internal: true, apogeeLaunch: 'Apogee Launch builds reaction wheels' },
  { id: 'prop', name: 'Propulsion & thrusters', group: 'Propulsion', desc: 'Station-keeping, plane phasing and the reserve held back for a controlled de-orbit at end of life.', metric: 'Propellant', unit: '%', start: 100, limit: 18, direction: 'down', noise: 0.15 },
  { id: 'adsb', name: 'AeroTrace ADS-B hosted payload', group: 'Hosted', desc: 'Space-based air traffic surveillance receiver in the 50 kg hosted payload bay — ~190,000 flights tracked per day.', metric: 'Decode rate', unit: '%', start: 99.2, limit: 94, direction: 'down', noise: 0.15 },
];

export const partById = new Map(PARTS.map((p) => [p.id, p]));

export interface PartSeries {
  days: string[];
  values: number[];
  forecast: { day: string; mean: number; lo: number; hi: number }[];
  current: number;
  health: number;
  rulDays: number | null;
  anomalies: { day: string; value: number; note: string }[];
}

const HIST = 180;
const FUT = 120;
const today = Date.UTC(2026, 10, 5);
const dayStr = (offset: number) => new Date(today + offset * 86400000).toISOString().slice(0, 10);

const seriesCache = new Map<string, PartSeries>();

/** Deterministic telemetry history + forecast for one part on one satellite. */
export function partSeries(sat: Pick<Sat, 'norad' | 'launched' | 'role'>, partId: string): PartSeries {
  const key = `${sat.norad}:${partId}`;
  const hit = seriesCache.get(key);
  if (hit) return hit;
  const p = partById.get(partId)!;
  const h = satHealth(sat);
  const r = rng(`${key}`);
  const age = 2026 - sat.launched;
  const span = Math.abs(p.limit - p.start);
  const sign = p.direction === 'up' ? 1 : -1;
  const failing = h.part === partId;
  // aging baseline: proportion of the way to the limit, by age
  const baseFrac = clamp(0.022 * age + r() * 0.08, 0, 0.35);
  const healthyRate = 0.00004 + r() * 0.00006;
  // failing parts: degradation starts at `onset` and crosses the limit at `rul`
  const rul = failing ? (h.status === 'critical' ? 14 + Math.floor(r() * 36) : 75 + Math.floor(r() * 80)) : 0;
  const onset = -150 + Math.floor(r() * 60);
  const fracAt = (d: number) => {
    const aging = baseFrac + healthyRate * (d + HIST);
    if (!failing || d <= onset) return aging;
    const t = (d - onset) / (rul - onset);
    return aging + (1 - aging) * t * t;
  };
  const values: number[] = [];
  const days: string[] = [];
  const anomalies: PartSeries['anomalies'] = [];
  for (let d = -HIST; d <= 0; d++) {
    const frac = fracAt(d);
    let v = p.start + sign * span * frac + gauss(r) * p.noise;
    if (failing && r() < 0.02 && d > -60) {
      v += sign * p.noise * 6;
      anomalies.push({ day: dayStr(d), value: v, note: 'Excursion beyond 3σ of fleet baseline' });
    }
    values.push(Math.round(v * 1000) / 1000);
    days.push(dayStr(d));
  }
  const current = values[values.length - 1];
  const forecast: PartSeries['forecast'] = [];
  let rulDays: number | null = null;
  for (let d = 1; d <= FUT; d++) {
    const mean = p.start + sign * span * fracAt(d);
    const band = p.noise * 2 + span * 0.0015 * d;
    forecast.push({ day: dayStr(d), mean: Math.round(mean * 1000) / 1000, lo: Math.round((mean - band) * 1000) / 1000, hi: Math.round((mean + band) * 1000) / 1000 });
    if (rulDays === null && (sign > 0 ? mean >= p.limit : mean <= p.limit)) rulDays = d;
  }
  const dist = clamp(sign > 0 ? (p.limit - current) / span : (current - p.limit) / span, 0, 1);
  let health = Math.round(clamp(30 + dist * 74, 0, 100));
  if (failing) health = Math.min(health, h.status === 'critical' ? 38 + Math.round(r() * 8) : 62 + Math.round(r() * 8));
  const res: PartSeries = { days, values, forecast, current, health, rulDays, anomalies };
  seriesCache.set(key, res);
  return res;
}

export function partsHealth(sat: Pick<Sat, 'norad' | 'launched' | 'role'>) {
  return PARTS.map((p) => ({ part: p, ...partSeries(sat, p.id) }));
}

/** Telemetry value at a day offset (negative = history, positive = forecast mean). */
export function valueAt(s: PartSeries, d: number) {
  if (d <= 0) return s.values[Math.max(0, s.values.length - 1 + d)];
  return s.forecast[Math.min(s.forecast.length - 1, d - 1)].mean;
}

export function healthFromValue(p: PartDef, v: number) {
  const span = Math.abs(p.limit - p.start);
  const dist = clamp(p.direction === 'up' ? (p.limit - v) / span : (v - p.limit) / span, 0, 1);
  return Math.round(clamp(30 + dist * 74, 0, 100));
}

export function healthAtDay(sat: Pick<Sat, 'norad' | 'launched' | 'role'>, partId: string, d: number) {
  const s = partSeries(sat, partId);
  if (d === 0) return s.health;
  return Math.min(100, healthFromValue(partById.get(partId)!, valueAt(s, d)));
}

export const RECOMMENDATIONS: Record<string, string> = {
  rw2: 'Shift momentum management to wheels 1/3/4, schedule a bearing re-lube thermal cycle, and pre-position the cold-spare wheel. If friction keeps rising, plan a wheel swap-out maneuver window.',
  rw1: 'Rebalance wheel speeds and monitor torque at higher sampling.',
  rw3: 'Rebalance wheel speeds and monitor torque at higher sampling.',
  rw4: 'Cold spare — exercise quarterly to confirm readiness.',
  battery: 'Reduce depth of discharge by trimming payload load during eclipse; adjust charge voltage limit; flag satellite for earlier spare activation in this plane.',
  saL: 'Re-map string switching to bypass degraded strings and re-budget power for peak beam load hours.',
  saR: 'Re-map string switching to bypass degraded strings and re-budget power for peak beam load hours.',
  mma: 'Re-weight beamforming to neighbor elements, shift traffic of the affected beam to adjacent satellites, and open a payload anomaly ticket.',
  xlAft: 'Reroute in-plane traffic via cross-plane links and increase coding margin on the affected link.',
  xlFwd: 'Reroute in-plane traffic via cross-plane links and increase coding margin on the affected link.',
  st1: 'Fall back to star tracker 2 as prime; update stray-light exclusion zones near the Sun/Earth limb.',
  st2: 'Fall back to star tracker 1 as prime.',
  feeder1: 'Switch prime feeder link to antenna B and run a gimbal calibration sweep at the next gateway pass.',
  feeder2: 'Switch prime feeder link to antenna A and run a gimbal calibration sweep.',
  prop: 'Protect the de-orbit reserve: reduce station-keeping cadence and update end-of-life disposal plan.',
  adsb: 'Notify AeroTrace operations; increase overlap from adjacent satellites for affected airspace.',
};

export const healthHex = (v: number) => (v >= 80 ? '#23e5a0' : v >= 60 ? '#ffb648' : '#ff4d6a');
