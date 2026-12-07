// Validates every verified query in a semantic-view YAML with Cortex Analyst (logical SQL -> physical SQL via
// SYSTEM$CORTEX_ANALYST_SVA_TOOL validate_verified_queries), then executes the expanded SQL and prints row counts + first rows.
// Usage: node scripts/mesh/run-vqrs.mjs cortex_project/STRATOSIGNAL_BUSINESS_SV.sv.yaml
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const file = process.argv[2];
const text = fs.readFileSync(file, 'utf8');
const [model, vqText] = text.split(/\nverified_queries:\n/);
// Minimal extraction of verified_queries (name/question/sql) from the YAML we author.
const items = ('\n' + (vqText ?? '')).split(/\n  - name: /).slice(1).map((blk) => {
  const name = blk.split('\n')[0].trim();
  const question = ((blk.match(/\n    question: (.*)/) || [])[1] ?? '').replace(/^"|"$/g, '');
  const sqlBlock = blk.split(/\n    sql: [|>]-?\n/)[1] ?? '';
  const sql = sqlBlock.split('\n').filter((l) => l.startsWith('      ')).map((l) => l.slice(6)).join('\n');
  return { name, question, sql };
});

const snow = (q) => JSON.parse(execFileSync('snow', ['sql', '-c', process.env.SNOWFLAKE_CONNECTION_NAME || 'default', '--enable-templating', 'NONE', '--format', 'json', '-q', q], { encoding: 'utf8', maxBuffer: 64e6 }));

const payload = { tool: 'validate_verified_queries', parameters: { semantic_model: model + '\n', sqls: items.map((i) => i.sql), warehouse: 'STRATOSIGNAL_MESH_WH', is_semantic_view: true } };
if (JSON.stringify(payload).includes('$$')) throw new Error('payload contains $$');
const res = snow(`SELECT SYSTEM$CORTEX_ANALYST_SVA_TOOL($$${JSON.stringify(payload)}$$) AS R`);
const first = Array.isArray(res[0]) ? res[res.length - 1][0] : res[0];
const raw = JSON.parse(first.R);
const results = (typeof raw.result === 'string' ? JSON.parse(raw.result) : raw.result)?.results ?? [];

let ok = 0;
items.forEach((it, i) => {
  const r = results[i] ?? {};
  if (!r.valid) {
    console.log(`INVALID ${it.name}: ${String(r.error ?? 'no result').replace(/\s+/g, ' ').slice(0, 400)}`);
    return;
  }
  try {
    const out = snow(`USE WAREHOUSE STRATOSIGNAL_MESH_WH; ${r.expanded_sql}`);
    const rows = out[out.length - 1];
    ok++;
    console.log(`PASS ${it.name} (${rows.length} rows)  ${JSON.stringify(rows.slice(0, 2)).slice(0, 300)}`);
  } catch (e) {
    console.log(`FAIL ${it.name}: ${String(e.stdout || e.message).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
});
console.log(`${ok}/${items.length} verified queries valid and executed`);
