// Parity check: the in-browser scorer (src/ml/gbdt.ts) must match the Snowflake Model Registry model it was exported
// from. Scores 200 random training rows per model in Snowflake (MODEL(...)!PREDICT_PROBA / !PREDICT) and in JS.
// Also checks the feature lists match the server allowlist in server/mlApi.mjs.
// Run: node --env-file=.env.local scripts/ml/05_parity.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from './sf.mjs';
import { predict } from '../../src/ml/gbdt.ts';
import { MODELS } from '../../server/mlApi.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TABLE = { launch: 'LAUNCH_ATTEMPTS', hurricane: 'HURRICANE_TOWER_OUTCOMES', restore: 'HURRICANE_TOWER_OUTCOMES', quake: 'QUAKE_TOWER_OUTCOMES' };
let failed = false;

for (const key of Object.keys(TABLE)) {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, `public/data/ml/${key}.json`), 'utf8'));
  const spec = MODELS[key];
  if (JSON.stringify(spec.features.map(([f]) => f)) !== JSON.stringify(m.features)) {
    console.log(`FAIL ${key}: server/mlApi.mjs features differ from the exported model`);
    failed = true;
    continue;
  }
  const cols = m.features.join(', ');
  const { rows } = await sql(
    `SELECT ${cols}, MODEL(${m.model}, ${m.version})!${spec.method}(${cols}) AS R FROM STRATOSIGNAL_MESH.ML.${TABLE[key]} SAMPLE (200 ROWS)`,
  );
  let worst = 0;
  for (const r of rows) {
    const row = Object.fromEntries(m.features.map((f, i) => [f, Number(r[i])]));
    const out = JSON.parse(r[m.features.length]);
    const keys = Object.keys(out).sort();
    const sf = Number(out[keys[keys.length - 1]]);
    const js = predict(m, row);
    // Classifiers: absolute probability gap. Regressor: relative gap (hours).
    const gap = m.kind === 'clf' ? Math.abs(sf - js) : Math.abs(sf - js) / Math.max(1, Math.abs(sf));
    worst = Math.max(worst, gap);
  }
  const ok = worst < 1e-4;
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${key.padEnd(9)} ${m.model} ${m.version}: ${rows.length} rows, max gap ${worst.toExponential(2)}`);
}
// Positive control: a perturbed model must fail the same comparison, or the check proves nothing.
{
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/ml/launch.json'), 'utf8'));
  const row = Object.fromEntries(m.features.map((f) => [f, m.medians[f]]));
  const a = predict(m, row);
  m.trees[0].t = m.trees[0].t.map((v, i) => (m.trees[0].f[i] < 0 ? v + 0.5 : v));
  const b = predict(m, row);
  console.log(Math.abs(a - b) > 1e-4 ? 'PASS control: perturbed tree changes the score' : 'FAIL control: perturbation not detected');
  failed ||= !(Math.abs(a - b) > 1e-4);
}
process.exit(failed ? 1 : 0);
