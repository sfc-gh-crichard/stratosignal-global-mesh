// Pulls the exported XGBoost trees from @STRATOSIGNAL_MESH.ML.ML_STAGE into public/data/ml/<key>.json for in-browser scoring.
// Run after CALL STRATOSIGNAL_MESH.ML.TRAIN_SCENARIO_MODELS():  node --env-file=.env.local scripts/ml/04_export.mjs
//
// The nested xgboost JSON dump is flattened per tree into parallel arrays indexed by node id (see src/ml/gbdt.ts):
//   f: feature index (-1 = leaf), t: split threshold (or leaf value), y: child when x < t, n: child otherwise, m: child when missing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from './sf.mjs';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/data/ml');
fs.mkdirSync(OUT, { recursive: true });

function flatten(root, features) {
  const nodes = [];
  const walk = (n) => {
    nodes.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(root);
  const size = Math.max(...nodes.map((n) => n.nodeid)) + 1;
  const T = { f: Array(size).fill(-1), t: Array(size).fill(0), y: Array(size).fill(0), n: Array(size).fill(0), m: Array(size).fill(0) };
  for (const n of nodes) {
    const i = n.nodeid;
    if ('leaf' in n) {
      T.t[i] = n.leaf;
      continue;
    }
    const fi = features.indexOf(n.split);
    if (fi < 0) throw new Error(`unknown split feature ${n.split}`);
    T.f[i] = fi;
    // The dump prints float32 thresholds with 9 significant digits; fround recovers the exact float32 xgboost compares
    // against, so values sitting on a split (e.g. 60.2) branch the same way as in Snowflake.
    T.t[i] = Math.fround(n.split_condition);
    T.y[i] = n.yes;
    T.n[i] = n.no;
    T.m[i] = n.missing;
  }
  return T;
}

for (const key of ['launch', 'hurricane', 'restore', 'quake']) {
  const { rows } = await sql(`SELECT $1 FROM @STRATOSIGNAL_MESH.ML.ML_STAGE/${key}.json (FILE_FORMAT => 'STRATOSIGNAL_MESH.ML.JSON_FF')`);
  if (rows.length !== 1) throw new Error(`${key}: expected 1 row, got ${rows.length}`);
  const m = JSON.parse(rows[0][0]);
  const out = { ...m, trees: m.trees.map((t) => flatten(t, m.features)) };
  fs.writeFileSync(path.join(OUT, `${key}.json`), JSON.stringify(out));
  const kb = Math.round(fs.statSync(path.join(OUT, `${key}.json`)).size / 1024);
  console.log(`${key}.json  ${m.model} ${m.version}  trees=${m.trees.length}  ${kb} KB  ${JSON.stringify(m.metrics)}`);
}
