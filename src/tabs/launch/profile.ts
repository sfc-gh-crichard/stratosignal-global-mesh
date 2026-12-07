// Synthetic but physically-plausible Ember-class ascent profile (seconds from liftoff).
export interface MissionEvent {
  t: number;
  id: string;
  label: string;
  desc: string;
}

export const EVENTS: MissionEvent[] = [
  { t: -10, id: 'terminal', label: 'Terminal count', desc: 'Autonomous launch sequence takes control; vehicle on internal power.' },
  { t: -2, id: 'ignition', label: 'Engine ignition', desc: '9 Rutherford engines start — electric pumps driven by lithium-polymer batteries.' },
  { t: 0, id: 'liftoff', label: 'Liftoff', desc: 'Release from the strongback; the vehicle clears the pad and begins its pitch-over downrange.' },
  { t: 68, id: 'maxq', label: 'Max-Q', desc: 'Peak aerodynamic pressure on the vehicle.' },
  { t: 150, id: 'meco', label: 'MECO', desc: 'Main engine cut-off — first stage burn complete.' },
  { t: 153, id: 'sep1', label: 'Stage separation', desc: 'First stage separates; carbon-composite booster falls away.' },
  { t: 156, id: 'ses', label: '2nd stage ignition', desc: 'Single vacuum-optimized Rutherford ignites.' },
  { t: 185, id: 'fairing', label: 'Fairing separation', desc: 'Payload fairing halves jettison above the sensible atmosphere.' },
  { t: 380, id: 'swap', label: 'Battery hot-swap', desc: 'Depleted pump batteries are jettisoned and a fresh pack takes over mid-burn.' },
  { t: 530, id: 'seco', label: 'SECO', desc: 'Second engine cut-off — orbital velocity reached.' },
  { t: 540, id: 'kick', label: 'Kick stage separation', desc: 'Kick stage separates; Curie engine circularizes before payload deploy (~T+52 min).' },
];

export interface Sample {
  t: number;
  alt: number; // km
  vel: number; // m/s
  acc: number; // g
  q: number; // kPa
  down: number; // km
  pitch: number; // deg from vertical
  thr: number; // %
  batt: number; // % stage-2 pump battery
}

const smooth = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
};

export function altAt(t: number) {
  if (t <= 0) return 0;
  if (t <= 150) return 75 * Math.pow(t / 150, 1.95);
  if (t <= 530) return 75 + 155 * smooth((t - 150) / 380) ** 0.85;
  return 230;
}
export function velAt(t: number) {
  if (t <= 0) return 0;
  if (t <= 150) return 2250 * Math.pow(t / 150, 1.45);
  if (t <= 156) return 2250 - (t - 150) * 3;
  if (t <= 530) return 2232 + (7650 - 2232) * Math.pow((t - 156) / 374, 1.12);
  return 7650;
}
export const pitchAt = (t: number) => (t <= 8 ? 0 : Math.min(84, 84 * smooth((t - 8) / 420)));

/** Weather inputs that shape the ascent (see sites.ts Weather). Defaults reproduce the original calm-day profile. */
export interface AscentWeather {
  upperKt: number; // 250 hPa wind: shear loads peak around Max-Q
  tempF: number; // cold pump batteries deliver less
}
const CALM: AscentWeather = { upperKt: 60, tempF: 65 };

export function buildProfile(wx: AscentWeather = CALM): Sample[] {
  const out: Sample[] = [];
  let down = 0;
  // Wind shear adds aerodynamic load in the 8-16 km band; cold costs pump-battery capacity.
  const shear = Math.max(0, wx.upperKt - 60) / 100;
  const cold = 1 + Math.max(0, 50 - wx.tempF) / 90;
  for (let t = 0; t <= 600; t++) {
    const v = velAt(t);
    const v2 = velAt(t + 1);
    const g = 9.80665;
    const thrusting = (t > 0 && t < 150) || (t > 156 && t < 530);
    const acc = thrusting ? (v2 - v) / g + Math.cos((pitchAt(t) * Math.PI) / 180) : 0;
    const h = altAt(t);
    const rho = 1.225 * Math.exp(-h / 8.5);
    const band = Math.exp(-(((h - 12) / 5) ** 2));
    const q = ((0.5 * rho * v * v) / 1000) * (1 + 0.55 * shear * band);
    down += (v * Math.sin((pitchAt(t) * Math.PI) / 180)) / 1000;
    const thr = t < 150 ? (t > 55 && t < 80 ? 82 : 100) : t > 156 && t < 530 ? 100 : 0;
    let batt = 100;
    if (t > 156) batt = t < 380 ? 100 - ((t - 156) / 224) * 78 * cold : t < 530 ? 100 - ((t - 380) / 150) * 55 * cold : 100 - 55 * cold;
    out.push({ t, alt: Math.round(h * 100) / 100, vel: Math.round(v), acc: Math.round(Math.max(0, acc) * 100) / 100, q: Math.round(q * 100) / 100, down: Math.round(down * 10) / 10, pitch: Math.round(pitchAt(t)), thr, batt: Math.max(0, Math.round(batt)) });
  }
  return out;
}

export const PROFILE: Sample[] = buildProfile();

export const sampleOf = (p: Sample[], t: number) => p[Math.max(0, Math.min(p.length - 1, Math.floor(t)))];
export const sampleAt = (t: number) => sampleOf(PROFILE, t);

export const stageAt = (t: number) => (t < 0 ? 'Pre-launch' : t < 153 ? 'Stage 1' : t < 540 ? 'Stage 2' : 'Kick Stage');

// Ground track from the launch site along its launch azimuth (downrange distance from the ascent profile).
export const LC1 = { lat: -39.262, lon: 177.865 };
export function trackAt(t: number, pad: { lat: number; lon: number; az: number } = { ...LC1, az: 190 }): [number, number] {
  const s = sampleAt(t);
  const az = (pad.az * Math.PI) / 180;
  const d = s.down / 6371;
  const lat1 = (pad.lat * Math.PI) / 180;
  const lon1 = (pad.lon * Math.PI) / 180;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(az));
  const lon2 = lon1 + Math.atan2(Math.sin(az) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [((lon2 * 180) / Math.PI + 540) % 360 - 180, (lat2 * 180) / Math.PI];
}

/** Public Ember record (including HASTE), by calendar year. */
export const LAUNCHES_BY_YEAR = [
  { y: 2017, n: 1, fail: 1 },
  { y: 2018, n: 3, fail: 0 },
  { y: 2019, n: 6, fail: 0 },
  { y: 2020, n: 7, fail: 1 },
  { y: 2021, n: 6, fail: 1 },
  { y: 2022, n: 9, fail: 0 },
  { y: 2023, n: 10, fail: 1 },
  { y: 2024, n: 16, fail: 0 },
  { y: 2025, n: 21, fail: 0 },
  { y: 2026, n: 20, fail: 0 },
];
