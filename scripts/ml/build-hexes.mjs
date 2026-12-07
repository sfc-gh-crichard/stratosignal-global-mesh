// Builds public/data/mkt/towers-r5.json from scripts/raw/mkt-opencellid-r5.json (STRATOSIGNAL_MESH.ML.TOWER_HEX_R5).
// Each H3 res-5 cell gets its centre and the US county (FIPS) it falls in, so the app can join FEMA NRI risk scores
// as model features. Cells outside a US county (Mexico, Cuba, open water) are dropped.
// Run: node scripts/ml/build-hexes.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as h3 from 'h3-js';
import * as topo from 'topojson-client';
import { geoContains, geoBounds } from 'd3-geo';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/raw/mkt-opencellid-r5.json'), 'utf8'));
const idx = Object.fromEntries(raw.columns.map((c, i) => [c, i]));
const us = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/geo/us-counties-10m.json'), 'utf8'));
const counties = topo.feature(us, us.objects.counties).features.map((f) => ({ f, b: geoBounds(f) }));

const out = [];
let dropped = 0;
for (const r of raw.rows) {
  const h = r[idx.HEX];
  const [lat, lon] = h3.cellToLatLng(h);
  const hit = counties.find(({ f, b }) => lon >= b[0][0] - 0.01 && lon <= b[1][0] + 0.01 && lat >= b[0][1] - 0.01 && lat <= b[1][1] + 0.01 && geoContains(f, [lon, lat]));
  if (!hit) {
    dropped++;
    continue;
  }
  out.push({ h, lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4, n: Number(r[idx.N]), g: r[idx.REGION] === 'CA' ? 'CA' : 'GULF', f: String(hit.f.id) });
}
fs.writeFileSync(path.join(ROOT, 'public/data/mkt/towers-r5.json'), JSON.stringify(out));
const kb = Math.round(fs.statSync(path.join(ROOT, 'public/data/mkt/towers-r5.json')).size / 1024);
console.log(`towers-r5.json: ${out.length} cells (${dropped} outside US counties dropped), ${kb} KB`);
