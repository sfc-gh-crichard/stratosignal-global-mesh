// Builds compact JSON data files for the app from:
//  - Snowflake Marketplace extracts (scripts/raw/mkt-*.json, produced by scripts/extract-marketplace.sql)
//  - CelesTrak GP/OMM snapshots (scripts/raw/celestrak-*.json)
//  - world-atlas / us-atlas TopoJSON
// Run: node scripts/build-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sat from 'satellite.js';
import * as h3 from 'h3-js';
import * as topo from 'topojson-client';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'scripts/raw');
const OUT = path.join(ROOT, 'public/data');
for (const d of ['orbits', 'mkt', 'geo']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (rel, obj) => {
  const f = path.join(OUT, rel);
  fs.writeFileSync(f, JSON.stringify(obj));
  console.log(`  wrote ${rel} (${(fs.statSync(f).size / 1024).toFixed(0)} KB)`);
};
const num = (v) => (v === null || v === undefined || v === 'NULL' || v === '' ? null : Number(v));
const str = (v) => (v === null || v === undefined || v === 'NULL' ? null : String(v));
const rowsOf = (file) => {
  const j = readJson(path.join(RAW, file));
  const idx = Object.fromEntries(j.columns.map((c, i) => [c, i]));
  return { rows: j.rows, idx, meta: j.metadata };
};

// ---------------------------------------------------------------------------
// 1. Orbits: StratoSignal NEXT with plane/slot assignment
// ---------------------------------------------------------------------------
console.log('Orbits');
const MU = 398600.4418;
const RE = 6378.137;
const altFromMM = (mm) => {
  const n = (mm * 2 * Math.PI) / 86400;
  return Math.cbrt(MU / (n * n)) - RE;
};
const stratosignal = readJson(path.join(RAW, 'celestrak-stratosignal-NEXT.json'));
const active = stratosignal.filter((o) => o.MEAN_MOTION > 14.33 && o.MEAN_MOTION < 14.36);
// Cluster RAAN into 6 planes using the circular gaps between sorted values
const sortedRaan = [...active].sort((a, b) => a.RA_OF_ASC_NODE - b.RA_OF_ASC_NODE);
const clusters = [];
for (const o of sortedRaan) {
  const last = clusters[clusters.length - 1];
  if (last && o.RA_OF_ASC_NODE - last[last.length - 1].RA_OF_ASC_NODE < 10) last.push(o);
  else clusters.push([o]);
}
// merge wraparound cluster (e.g. 358 & 2 deg)
if (clusters.length > 1) {
  const first = clusters[0];
  const last = clusters[clusters.length - 1];
  if (first[0].RA_OF_ASC_NODE + 360 - last[last.length - 1].RA_OF_ASC_NODE < 10) {
    clusters[0] = [...last, ...first];
    clusters.pop();
  }
}
const center = (c) => {
  const xs = c.map((o) => Math.cos((o.RA_OF_ASC_NODE * Math.PI) / 180));
  const ys = c.map((o) => Math.sin((o.RA_OF_ASC_NODE * Math.PI) / 180));
  const a = (Math.atan2(ys.reduce((s, v) => s + v, 0), xs.reduce((s, v) => s + v, 0)) * 180) / Math.PI;
  return (a + 360) % 360;
};
const centers = clusters.map((c) => ({ c, raan: center(c) })).sort((a, b) => a.raan - b.raan);
// largest circular gap marks the seam; the chain starts right after it
let maxGap = -1;
let startIdx = 0;
for (let i = 0; i < centers.length; i++) {
  const next = centers[(i + 1) % centers.length];
  const gap = (next.raan - centers[i].raan + 360) % 360;
  if (gap > maxGap) {
    maxGap = gap;
    startIdx = (i + 1) % centers.length;
  }
}
const chain = centers.map((_, i) => centers[(startIdx + i) % centers.length]);
const planeOf = new Map();
chain.forEach((p, pi) => {
  const withU = p.c.map((o) => ({ o, u: (o.ARG_OF_PERICENTER + o.MEAN_ANOMALY) % 360 }));
  withU.sort((a, b) => a.u - b.u);
  withU.forEach(({ o }, si) => planeOf.set(o.NORAD_CAT_ID, { plane: pi + 1, slot: si + 1 }));
});
const orbitMeta = stratosignal
  .map((o) => {
    const ps = planeOf.get(o.NORAD_CAT_ID);
    return {
      norad: o.NORAD_CAT_ID,
      name: o.OBJECT_NAME,
      intl: o.OBJECT_ID,
      plane: ps ? ps.plane : null,
      slot: ps ? ps.slot : null,
      role: ps ? 'active' : 'spare',
      altKm: Math.round(altFromMM(o.MEAN_MOTION)),
      launched: Number(o.OBJECT_ID.slice(0, 4)),
    };
  })
  .sort((a, b) => (a.plane ?? 9) - (b.plane ?? 9) || (a.slot ?? 0) - (b.slot ?? 0));
console.log(`  StratoSignal NEXT: ${stratosignal.length} objects, ${active.length} active, planes RAAN:`, chain.map((p) => `${p.raan.toFixed(1)} (${p.c.length})`).join(', '));
writeJson('orbits/stratosignal-next.json', { epochFetched: '2026-11-05', omm: stratosignal, meta: orbitMeta, planeRaan: chain.map((p) => p.raan) });

const debris33 = readJson(path.join(RAW, 'celestrak-stratosignal-33-debris.json'));
const debrisK = readJson(path.join(RAW, 'celestrak-cosmos-2251-debris.json'));
writeJson('orbits/debris.json', { stratosignal33: debris33, cosmos2251: debrisK });
writeJson('orbits/gps.json', readJson(path.join(RAW, 'celestrak-gps-ops.json')));
writeJson('orbits/globalstar.json', readJson(path.join(RAW, 'celestrak-globalstar.json')));

// ---------------------------------------------------------------------------
// 2. Conjunction screening: StratoSignal NEXT vs StratoSignal 33 / Cosmos 2251 debris
//    (public GP data, 24 h window, coarse screen + refinement; illustrative)
// ---------------------------------------------------------------------------
console.log('Conjunction screening');
const t0 = Date.parse('2026-11-05T00:00:00Z');
const H = 24 * 3600;
const STEP = 30;
const toRec = (o, src) => ({ o, src, rec: sat.json2satrec(o) });
const prim = stratosignal.map((o) => toRec(o, 'STRATOSIGNAL NEXT'));
const sec = [
  ...debris33.map((o) => toRec(o, 'STRATOSIGNAL 33 DEB')),
  ...debrisK.map((o) => toRec(o, 'COSMOS 2251 DEB')),
].filter(({ o }) => {
  const a = altFromMM(o.MEAN_MOTION) + RE;
  const perigee = a * (1 - o.ECCENTRICITY) - RE;
  const apogee = a * (1 + o.ECCENTRICITY) - RE;
  return apogee > 600 && perigee < 900;
});
console.log(`  primaries ${prim.length}, debris in band ${sec.length}`);
const posAt = (rec, ms) => {
  const pv = sat.propagate(rec, new Date(ms));
  return pv && pv.position ? pv.position : null;
};
const steps = Math.floor(H / STEP);
const P = prim.map(() => new Float64Array(steps * 3).fill(NaN));
const S = sec.map(() => new Float64Array(steps * 3).fill(NaN));
for (let k = 0; k < steps; k++) {
  const ms = t0 + k * STEP * 1000;
  prim.forEach((p, i) => {
    const r = posAt(p.rec, ms);
    if (r) P[i].set([r.x, r.y, r.z], k * 3);
  });
  sec.forEach((s, j) => {
    const r = posAt(s.rec, ms);
    if (r) S[j].set([r.x, r.y, r.z], k * 3);
  });
}
const best = [];
for (let i = 0; i < prim.length; i++) {
  for (let j = 0; j < sec.length; j++) {
    let md = Infinity;
    let mk = -1;
    const a = P[i];
    const b = S[j];
    for (let k = 0; k < steps; k++) {
      const dx = a[k * 3] - b[k * 3];
      const dy = a[k * 3 + 1] - b[k * 3 + 1];
      const dz = a[k * 3 + 2] - b[k * 3 + 2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < md) {
        md = d;
        mk = k;
      }
    }
    if (mk >= 0 && md < 400 * 400) best.push({ i, j, k: mk, d: Math.sqrt(md) });
  }
}
best.sort((a, b) => a.d - b.d);
const refined = best.slice(0, 120).map(({ i, j, k }) => {
  let md = Infinity;
  let mt = 0;
  for (let s = -STEP * 2; s <= STEP * 2; s += 0.5) {
    const ms = t0 + (k * STEP + s) * 1000;
    const a = posAt(prim[i].rec, ms);
    const b = posAt(sec[j].rec, ms);
    if (!a || !b) continue;
    const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    if (d < md) {
      md = d;
      mt = ms;
    }
  }
  const pa = sat.propagate(prim[i].rec, new Date(mt));
  const pb = sat.propagate(sec[j].rec, new Date(mt));
  const relV = Math.hypot(pa.velocity.x - pb.velocity.x, pa.velocity.y - pb.velocity.y, pa.velocity.z - pb.velocity.z);
  const gd = sat.eciToGeodetic(pa.position, sat.gstime(new Date(mt)));
  return {
    primary: prim[i].o.OBJECT_NAME,
    primaryNorad: prim[i].o.NORAD_CAT_ID,
    secondary: sec[j].o.OBJECT_NAME,
    secondaryNorad: sec[j].o.NORAD_CAT_ID,
    secondarySrc: sec[j].src,
    tca: new Date(mt).toISOString(),
    missKm: Math.round(md * 100) / 100,
    relVelKms: Math.round(relV * 100) / 100,
    lat: Math.round(sat.degreesLat(gd.latitude) * 100) / 100,
    lon: Math.round(sat.degreesLong(gd.longitude) * 100) / 100,
    altKm: Math.round(gd.height),
  };
});
const seenPair = new Set();
const conj = refined
  .sort((a, b) => a.missKm - b.missKm)
  .filter((c) => {
    const k = `${c.primaryNorad}-${c.secondaryNorad}`;
    if (seenPair.has(k)) return false;
    seenPair.add(k);
    return true;
  })
  .slice(0, 30);
console.log(`  closest approach: ${conj[0]?.missKm} km (${conj[0]?.primary} vs ${conj[0]?.secondary})`);
writeJson('orbits/conjunctions.json', { windowStart: new Date(t0).toISOString(), hours: 24, stepSec: STEP, screened: prim.length * sec.length, events: conj });

// ---------------------------------------------------------------------------
// 3. Marketplace: Wingbits ADS-B flights + GPS integrity hexes
// ---------------------------------------------------------------------------
console.log('Marketplace: Wingbits ADS-B');
{
  const { rows, idx } = rowsOf('mkt-wingbits-flights.json');
  const flights = rows.map((r) => ({
    h: str(r[idx.HEX]),
    c: (str(r[idx.CS]) || '').trim() || null,
    k: str(r[idx.CAT]),
    n: num(r[idx.NACP]),
    g: num(r[idx.GS]),
    a: num(r[idx.ALT]),
    p: (r[idx.PATH] || []).map((q) => [Number(q[0]), Number(q[1]), Number(q[2]), Number(q[3])]),
  })).filter((f) => f.p.length >= 2);
  writeJson('mkt/flights.json', flights);

  const g = rowsOf('mkt-wingbits-gps-hex.json');
  const hex = g.rows.map((r) => ({
    h: r[g.idx.HEX],
    n: num(r[g.idx.AIRCRAFT]),
    b: num(r[g.idx.BAD]),
    p: num(r[g.idx.MEAN_NACP]),
    i: num(r[g.idx.MEAN_NIC]),
    m: num(r[g.idx.MSGS]),
  }));
  writeJson('mkt/gps-hex.json', hex);
}

// ---------------------------------------------------------------------------
// 4. Marketplace: OpenCelliD towers + whitespace analysis (res-2 cells)
// ---------------------------------------------------------------------------
console.log('Marketplace: OpenCelliD');
{
  const { rows, idx } = rowsOf('mkt-opencellid-hex.json');
  const towers = rows.map((r) => ({
    h: r[idx.HEX],
    n: num(r[idx.N]),
    g: num(r[idx.GSM]),
    u: num(r[idx.UMTS]),
    l: num(r[idx.LTE]),
    r: num(r[idx.NR]),
    mcc: str(r[idx.MCC]),
    rg: num(r[idx.MED_RANGE]),
  }));
  writeJson('mkt/towers-hex.json', towers);

  // land mask from world-atlas land-110m
  const landTopo = readJson(path.join(ROOT, 'node_modules/world-atlas/land-110m.json'));
  const land = topo.feature(landTopo, landTopo.objects.land);
  const polys = [];
  for (const f of land.features ?? [land]) {
    const geom = f.geometry;
    const list = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    for (const poly of list) {
      const ring = poly[0];
      let minX = 999, minY = 999, maxX = -999, maxY = -999;
      for (const [x, y] of ring) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      polys.push({ ring, minX, minY, maxX, maxY });
    }
  }
  const inRing = (x, y, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const isLand = (lat, lon) => polys.some((p) => lon >= p.minX && lon <= p.maxX && lat >= p.minY && lat <= p.maxY && inRing(lon, lat, p.ring));

  const covered = new Map();
  for (const t of towers) {
    const parent = h3.cellToParent(t.h, 2);
    covered.set(parent, (covered.get(parent) || 0) + t.n);
  }
  // flights per res-2 cell (real Wingbits traffic)
  const flightsJson = readJson(path.join(OUT, 'mkt/flights.json'));
  const fl = new Map();
  for (const f of flightsJson) {
    const seen = new Set();
    for (const q of f.p) seen.add(h3.latLngToCell(q[1], q[0], 2));
    for (const c of seen) fl.set(c, (fl.get(c) || 0) + 1);
  }
  const all = h3.getRes0Cells().flatMap((c) => h3.cellToChildren(c, 2));
  const cells = all.map((c) => {
    const [lat, lon] = h3.cellToLatLng(c);
    return { h: c, t: covered.get(c) || 0, land: isLand(lat, lon) ? 1 : 0, f: fl.get(c) || 0, lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };
  });
  const landCells = cells.filter((c) => c.land);
  const stats = {
    totalCells: cells.length,
    coveredCells: cells.filter((c) => c.t > 0).length,
    landCells: landCells.length,
    landUncovered: landCells.filter((c) => c.t === 0).length,
    oceanCells: cells.length - landCells.length,
    towers: towers.reduce((s, t) => s + t.n, 0),
  };
  console.log('  whitespace stats', stats);
  writeJson('mkt/whitespace-r2.json', { stats, cells });
}

// ---------------------------------------------------------------------------
// 5. Marketplace: Lloyd's List Intelligence Strait of Hormuz AIS
// ---------------------------------------------------------------------------
console.log('Marketplace: LLI Hormuz AIS');
{
  const { rows, idx } = rowsOf('mkt-lli-hormuz-tracks.json');
  const out = { feb: [], mar: [] };
  const hav = (a, b) => {
    const R = 6371;
    const dLat = ((b[1] - a[1]) * Math.PI) / 180;
    const dLon = ((b[0] - a[0]) * Math.PI) / 180;
    const la1 = (a[1] * Math.PI) / 180;
    const la2 = (b[1] * Math.PI) / 180;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  };
  for (const r of rows) {
    const p = (r[idx.PATH] || []).map((q) => [Number(q[0]), Number(q[1]), Number(q[2])]);
    if (!p.length) continue;
    let maxKn = 0;
    const jumps = [];
    for (let i = 1; i < p.length; i++) {
      const km = hav(p[i - 1], p[i]);
      const hrs = Math.max(1, p[i][2] - p[i - 1][2]) / 3600;
      const kn = km / 1.852 / hrs;
      if (kn > maxKn) maxKn = kn;
      if (kn > 60 && km > 20) jumps.push([p[i - 1][0], p[i - 1][1], p[i][0], p[i][1], Math.round(km)]);
    }
    out[r[idx.SNAP]].push({
      m: str(r[idx.MMSI]),
      nm: str(r[idx.NAME]),
      t: num(r[idx.TYP]),
      s: num(r[idx.SOG]),
      nv: num(r[idx.NAV]),
      d: str(r[idx.DEST]),
      dr: num(r[idx.DRAUGHT]),
      p,
      sp: jumps.length ? 1 : 0,
      j: jumps,
      mx: Math.round(maxKn),
    });
  }
  console.log(`  feb ${out.feb.length} vessels (${out.feb.filter((v) => v.sp).length} spoof-like jumps), mar ${out.mar.length} (${out.mar.filter((v) => v.sp).length})`);
  writeJson('mkt/hormuz-ais.json', out);
}

// ---------------------------------------------------------------------------
// 6. Marketplace: Ambee disasters + FEMA NRI counties
// ---------------------------------------------------------------------------
console.log('Marketplace: Ambee + FEMA');
{
  const { rows, idx } = rowsOf('mkt-ambee-disasters.json');
  const ev = rows
    .filter((r) => str(r[idx.SRC]) !== 'australia_disasters')
    .map((r) => ({
      id: str(r[idx.ID]),
      t: str(r[idx.TYP]),
      nm: str(r[idx.NAME]),
      dt: str(r[idx.DT]),
      lat: num(r[idx.LAT]),
      lon: num(r[idx.LON]),
      cc: str(r[idx.CC]),
      src: str(r[idx.SRC]),
      al: str(r[idx.ALERT]),
      city: str(r[idx.CITY]),
      st: str(r[idx.ST]),
    }))
    .filter((e) => e.lat !== null && e.lon !== null);
  writeJson('mkt/ambee-events.json', ev);

  const f = rowsOf('mkt-fema-nri-counties.json');
  const byFips = {};
  for (const r of f.rows) {
    byFips[r[f.idx.FIPS]] = {
      c: str(r[f.idx.COUNTY]),
      s: str(r[f.idx.ST]),
      pop: num(r[f.idx.POP]),
      bv: num(r[f.idx.BV]),
      risk: num(r[f.idx.RISK]),
      rt: str(r[f.idx.RATING]),
      eal: num(r[f.idx.EAL]),
      sovi: num(r[f.idx.SOVI]),
      resl: num(r[f.idx.RESL]),
      hrcn: num(r[f.idx.HRCN]),
      wfir: num(r[f.idx.WFIR]),
      erqk: num(r[f.idx.ERQK]),
      cfld: num(r[f.idx.CFLD]),
      trnd: num(r[f.idx.TRND]),
    };
  }
  writeJson('mkt/fema-nri-counties.json', byFips);
}

// ---------------------------------------------------------------------------
// 7. Geo basemaps (TopoJSON copied as-is; converted in the browser)
// ---------------------------------------------------------------------------
console.log('Geo');
for (const [src, dst] of [
  ['world-atlas/countries-110m.json', 'geo/countries-110m.json'],
  ['world-atlas/countries-50m.json', 'geo/countries-50m.json'],
  ['world-atlas/land-110m.json', 'geo/land-110m.json'],
  ['us-atlas/counties-10m.json', 'geo/us-counties-10m.json'],
  ['us-atlas/states-10m.json', 'geo/us-states-10m.json'],
]) {
  fs.copyFileSync(path.join(ROOT, 'node_modules', src), path.join(OUT, dst));
  console.log(`  copied ${dst}`);
}

// Textures
const TEX = path.join(ROOT, 'public/textures');
fs.mkdirSync(TEX, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'node_modules/three-globe/example/clouds/clouds.png'), path.join(TEX, 'clouds.png'));
for (const t of ['earth-blue-marble.jpg', 'earth-night.jpg', 'earth-water.png', 'earth-topology.png', 'night-sky.png', 'earth-dark.jpg']) {
  fs.copyFileSync(path.join(ROOT, 'node_modules/three-globe/example/img', t), path.join(TEX, t));
}
console.log('  textures copied');
console.log('Done.');
