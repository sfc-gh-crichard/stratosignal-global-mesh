// "What to do about it": turns a finished scenario run into a short, concrete response plan. Every number comes from
// the run itself (or a cheap what-if re-run of the same models), so the plan changes with the storm or the quake.
import type { GbdtModel } from '@/ml/gbdt';
import type { ScenarioCell } from './cells';
import { peopleAffected, simulateHurricane, LANDFALLS, type HurricaneSim } from './hurricane';
import { simulateQuake, type QuakeSim } from './quake';

export type Actor = 'Responders' | 'Carriers' | 'StratoSignal';

export interface ActionItem {
  who: Actor;
  title: string;
  detail: string;
}

export interface ActionPlan {
  headline: string;
  items: ActionItem[];
}

/** What-if backup level for the "add backup power" action: three days on generator. */
export const WHATIF_BACKUP_H = 72;

const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const days = (h: number) => (h >= 36 ? `${Math.round(h / 24)} days` : `${Math.round(h)} h`);

function quantile(xs: number[], q: number) {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** Counties ranked by people who lose cell service when the run's offline cells are down. */
function hardestHit(cells: { c: ScenarioCell; offline: boolean }[], n = 3) {
  const by = new Map<string, { name: string; pop: number; towers: number; off: number }>();
  for (const k of cells) {
    if (!k.c.county) continue;
    const e = by.get(k.c.f) ?? { name: k.c.county.c.replace(/ (County|Parish)$/, ''), pop: k.c.county.pop, towers: 0, off: 0 };
    e.towers += k.c.n;
    if (k.offline) e.off += k.c.n;
    by.set(k.c.f, e);
  }
  return [...by.values()]
    .map((e) => ({ name: e.name, people: e.towers ? (e.pop * e.off) / e.towers : 0 }))
    .filter((e) => e.people > 0)
    .sort((a, b) => b.people - a.people)
    .slice(0, n);
}

const offlineTowers = (cells: { c: ScenarioCell; offline: boolean }[]) => cells.reduce((s, k) => s + (k.offline ? k.c.n : 0), 0);
const peakSurge = (s: { curve: { surge: number }[] }) => Math.max(100, ...s.curve.map((c) => c.surge));

function backupItem(base: number, alt: number, structural: string, where: string): ActionItem {
  const saved = Math.max(0, base - alt);
  const share = base ? saved / base : 0;
  if (share >= 0.1) {
    return {
      who: 'Carriers',
      title: `Raise backup power to ${WHATIF_BACKUP_H} h at the sites ${where}`,
      detail: `Re-scored with the same Snowflake ML model, ${WHATIF_BACKUP_H} h of generator fuel keeps ${fmt(saved)} more towers on air (${Math.round(share * 100)}% fewer outages). Fuel up and pre-stage portable generators.`,
    };
  }
  return {
    who: 'Carriers',
    title: 'Extra backup power will not save these sites',
    detail: `Even at ${WHATIF_BACKUP_H} h of backup, only ${fmt(saved)} more towers stay up: ${structural}. Pre-stage satellite-backhauled cells on wheels (COWs) for the hardest-hit areas instead.`,
  };
}

export function hurricanePlan(sim: HurricaneSim, cells: ScenarioCell[], outage: GbdtModel, restore: GbdtModel): ActionPlan {
  const p = sim.params;
  const lf = LANDFALLS.find((l) => l.id === p.landfall)!;
  const down = sim.cells.filter((k) => k.offline);
  const people = peopleAffected(sim.cells.map((k) => ({ c: k.c, down: k.offline })));
  const top = hardestHit(sim.cells);
  const firstFail = down.length ? Math.min(...down.map((k) => k.failH)) : sim.landfallH;
  const lead = sim.landfallH - firstFail; // > 0: sites drop before landfall
  // Kits must be in place before the first site drops, with a working day to spare; never later than landfall −24 h.
  const stageBy = Math.max(24, Math.ceil((lead + 12) / 6) * 6);
  const alt = p.backupH >= WHATIF_BACKUP_H ? null : simulateHurricane({ ...p, backupH: WHATIF_BACKUP_H }, cells, outage, restore);
  const rest = down.map((k) => k.restoreH);
  const med = quantile(rest, 0.5);
  const p90 = quantile(rest, 0.9);
  const surge = peakSurge(sim) / 100;

  if (!down.length) {
    return {
      headline: `Cat ${p.category} at ${lf.name}: the network rides it out`,
      items: [
        { who: 'Responders', title: 'Hold kits at the county EOCs, no pre-deployment needed', detail: 'The model expects no towers to go dark on this track. Keep satellite phones charged at emergency operations centers in case the storm shifts.' },
        { who: 'StratoSignal', title: 'Normal staffing, watch the forecast cone', detail: 'Re-run if the track or intensity changes; a one-category jump or slower forward speed can flip this.' },
      ],
    };
  }
  const items: ActionItem[] = [
    {
      who: 'Responders',
      title: `Stage StratoSignal kits in ${list(top.map((t) => t.name))} by landfall −${stageBy} h`,
      detail: `${fmt(people)} people lose cell service along the path, ${fmt(top.reduce((s, t) => s + t.people, 0))} of them in these ${top.length} counties. Put push-to-talk radios and Stratus terminals at EOCs, hospitals, shelters and utility crews before winds arrive: the first sites drop ${lead > 0 ? `${Math.round(lead)} h before landfall` : lead === 0 ? 'at landfall' : `${Math.round(-lead)} h after landfall`}.`,
    },
    alt
      ? backupItem(sim.peakOfflineTowers, alt.peakOfflineTowers, 'most failures come from wind damage, not drained batteries', 'in the path')
      : { who: 'Carriers', title: `Backup is already at ${p.backupH} h: harden the rest`, detail: 'The remaining outages are wind and flood damage. Pre-stage satellite-backhauled cells on wheels (COWs) and crews just outside the cone.' },
    {
      who: 'Responders',
      title: `Plan on ${days(med)} without towers, up to ${days(p90)} for the slowest`,
      detail: `That is the Snowflake ML restore estimate (median and 90th percentile) for the sites that go dark. Keep satellite links in place until crews finish, not until the storm passes.`,
    },
    {
      who: 'StratoSignal',
      title: `Prepare for ${surge.toFixed(1)}× normal session volume`,
      detail: `Alert StratoSignal network ops and partners 72 h out: pre-activate SIMs and push-to-talk talkgroups for agencies in the cone, stage loaner devices, and watch network load over ${lf.sub}.`,
    },
  ];
  return { headline: `${fmt(sim.peakOfflineTowers)} towers dark, ${fmt(people)} people cut off`, items };
}

export function quakePlan(sim: QuakeSim, cells: ScenarioCell[], model: GbdtModel): ActionPlan {
  const p = sim.params;
  const down = sim.cells.filter((k) => k.offline);
  const people = peopleAffected(sim.cells.map((k) => ({ c: k.c, down: k.offline })));
  const top = hardestHit(sim.cells);
  const immediate = down.filter((k) => k.failH <= 1).reduce((s, k) => s + k.c.n, 0);
  const late = down.filter((k) => k.failH > 1);
  const lastFail = late.length ? Math.max(...late.map((k) => k.failH)) : 0;
  const total = offlineTowers(sim.cells);
  const alt = p.backupH >= WHATIF_BACKUP_H ? null : simulateQuake({ ...p, backupH: WHATIF_BACKUP_H }, cells, model);
  const surge = peakSurge(sim) / 100;

  if (!down.length) {
    return {
      headline: `M${p.mag.toFixed(1)}: towers ride it out`,
      items: [
        { who: 'Responders', title: 'No outage expected, keep standing kits ready', detail: 'The model expects no towers to go dark at this magnitude. Earthquakes give no warning, so satellite kits should already sit at EOCs and hospitals.' },
        { who: 'StratoSignal', title: 'Normal operations', detail: 'Try a larger magnitude or softer soil to see where the network starts to fail.' },
      ],
    };
  }
  const items: ActionItem[] = [
    {
      who: 'Responders',
      title: `Switch to satellite in the first hour in ${list(top.map((t) => t.name))}`,
      detail: `${fmt(immediate)} towers are down within an hour and ${fmt(people)} people lose service, ${fmt(top.reduce((s, t) => s + t.people, 0))} of them in these ${top.length} counties. Earthquakes give no warning, so StratoSignal radios and Stratus terminals must already be in place at EOCs, hospitals and fire stations.`,
    },
    alt
      ? backupItem(total, offlineTowers(alt.cells), 'the shaking damages the sites themselves', 'in the shaking zone')
      : { who: 'Carriers', title: `Backup is already at ${p.backupH} h: harden the rest`, detail: 'The remaining outages are structural. Pre-stage satellite-backhauled cells on wheels (COWs) outside the strongest shaking.' },
    late.length
      ? {
          who: 'Responders',
          title: `Do not stand down: ${fmt(late.reduce((s, k) => s + k.c.n, 0))} more towers fail over ${days(lastFail)}`,
          detail: 'Aftershocks and drained batteries keep knocking sites off air after the mainshock. Keep satellite links up through the whole aftershock window.',
        }
      : { who: 'Responders', title: 'The outage is set by the mainshock', detail: 'No further sites drop in the aftershock window; focus crews on restoring the sites already down.' },
    {
      who: 'StratoSignal',
      title: `Pre-provision now for ${surge.toFixed(1)}× normal session volume`,
      detail: 'There is no lead time after a quake. Keep standing push-to-talk talkgroups and pre-activated devices with California agencies and utilities, so demand can switch over in minutes.',
    },
  ];
  return { headline: `${fmt(total)} towers dark, ${fmt(people)} people cut off`, items };
}
