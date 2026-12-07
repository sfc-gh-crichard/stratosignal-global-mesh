// @ts-check
import fs from 'node:fs';

/**
 * Scenario ML API: POST /api/ml/score runs a registered Snowflake Model Registry model live (warehouse inference) so
 * the in-browser prediction can be checked against Snowflake. Only the allowlisted models and features below can be
 * called, every feature must be a finite number inside its range, and values travel as SQL API bind variables.
 *
 * Feature order must match the training tables in scripts/ml/02_training_data.sql (checked by scripts/ml/05_parity.mjs).
 *
 * @typedef {import('node:http').IncomingMessage} Req
 * @typedef {import('node:http').ServerResponse} Res
 * @typedef {import('./meshApi.mjs').MeshEnv} MeshEnv
 * @typedef {{ fqn: string; version: string; method: 'PREDICT_PROBA' | 'PREDICT'; features: [string, number, number][] }} ModelSpec
 */

/** @type {Record<string, ModelSpec>} */
export const MODELS = {
  launch: {
    fqn: 'STRATOSIGNAL_MESH.ML.LAUNCH_SCRUB_RISK',
    version: 'V1',
    method: 'PREDICT_PROBA',
    features: [
      ['SITE_IDX', 0, 4],
      ['TEMP_F', -20, 120],
      ['HUMIDITY_PCT', 0, 100],
      ['WIND_MPH', 0, 80],
      ['GUST_MPH', 0, 110],
      ['UPPER_WIND_KT', 0, 250],
      ['PRECIP_PCT', 0, 100],
      ['CLOUD_LOW_PCT', 0, 100],
    ],
  },
  hurricane: {
    fqn: 'STRATOSIGNAL_MESH.ML.HURRICANE_TOWER_OUTAGE',
    version: 'V1',
    method: 'PREDICT_PROBA',
    features: [
      ['PEAK_WIND_MPH', 0, 220],
      ['HOURS_HURRICANE', 0, 72],
      ['HOURS_TROPICAL', 0, 120],
      ['CFLD_RISK', 0, 100],
      ['HRCN_RISK', 0, 100],
      ['RESILIENCE', 0, 100],
      ['TOWER_LOG', 0, 11],
      ['BACKUP_HOURS', 0, 168],
    ],
  },
  restore: {
    fqn: 'STRATOSIGNAL_MESH.ML.HURRICANE_RESTORE_HOURS',
    version: 'V1',
    method: 'PREDICT',
    features: [
      ['PEAK_WIND_MPH', 0, 220],
      ['HOURS_HURRICANE', 0, 72],
      ['HOURS_TROPICAL', 0, 120],
      ['CFLD_RISK', 0, 100],
      ['HRCN_RISK', 0, 100],
      ['RESILIENCE', 0, 100],
      ['TOWER_LOG', 0, 11],
      ['BACKUP_HOURS', 0, 168],
    ],
  },
  quake: {
    fqn: 'STRATOSIGNAL_MESH.ML.QUAKE_TOWER_OUTAGE',
    version: 'V1',
    method: 'PREDICT_PROBA',
    features: [
      ['MMI', 1, 12],
      ['MAGNITUDE', 3, 9.5],
      ['STRONG_AFTERSHOCKS', 0, 200],
      ['SOIL_AMP', 0.5, 2.5],
      ['ERQK_RISK', 0, 100],
      ['RESILIENCE', 0, 100],
      ['TOWER_LOG', 0, 11],
      ['BACKUP_HOURS', 0, 168],
    ],
  },
};

const MAX_ROWS = 25;
const SPCS_TOKEN = '/snowflake/session/token';

/** Same credential rules as server/meshApi.mjs (container OAuth token on App Runtime, PAT locally). @param {MeshEnv} env */
function connection(env) {
  if (env.SNOWFLAKE_HOST && fs.existsSync(SPCS_TOKEN)) {
    const protocol = env.SNOWFLAKE_PROTOCOL || 'https';
    const port = env.SNOWFLAKE_PORT && !(protocol === 'https' && env.SNOWFLAKE_PORT === '443') ? `:${env.SNOWFLAKE_PORT}` : '';
    return { base: `${protocol}://${env.SNOWFLAKE_HOST}${port}`, token: fs.readFileSync(SPCS_TOKEN, 'utf8').trim(), type: 'OAUTH', role: undefined };
  }
  if (env.MESH_SNOWFLAKE_HOST && env.MESH_PAT) return { base: `https://${env.MESH_SNOWFLAKE_HOST}`, token: env.MESH_PAT, type: 'PROGRAMMATIC_ACCESS_TOKEN', role: env.MESH_ROLE };
  return null;
}

/** @param {Res} res @param {number} status @param {unknown} body */
function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** @param {Req} req @returns {Promise<Record<string, unknown>>} */
async function readBody(req) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 100_000) throw new Error('Request too large');
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/**
 * Validates rows against the spec; returns the error text or the flattened values, (row index, ...features) per row.
 * @param {ModelSpec} spec
 * @param {unknown} rows
 * @returns {{ error: string } | { values: number[]; n: number }}
 */
export function validateRows(spec, rows) {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_ROWS) return { error: `rows must be an array of 1-${MAX_ROWS} objects` };
  /** @type {number[]} */
  const values = [];
  for (const [k, r] of rows.entries()) {
    if (!r || typeof r !== 'object') return { error: 'each row must be an object' };
    values.push(k);
    for (const [name, lo, hi] of spec.features) {
      const v = /** @type {Record<string, unknown>} */ (r)[name];
      if (typeof v !== 'number' || !Number.isFinite(v)) return { error: `${name} must be a number` };
      if (v < lo || v > hi) return { error: `${name} must be between ${lo} and ${hi}` };
      values.push(v);
    }
  }
  return { values, n: rows.length };
}

/**
 * The SQL text only ever contains allowlisted identifiers and `?` placeholders. Rows carry an index and are ordered by
 * it: the model function is vectorized and does not preserve VALUES order on its own.
 * @param {ModelSpec} spec @param {number} n
 */
export function scoreSql(spec, n) {
  const cols = spec.features.map(([f]) => f);
  const tuple = `(${['?', ...cols.map(() => '?')].join(', ')})`;
  return `SELECT T.IDX, MODEL(${spec.fqn}, ${spec.version})!${spec.method}(${cols.map((c) => `T.${c}`).join(', ')}) AS R FROM VALUES ${Array.from({ length: n }, () => tuple).join(', ')} AS T(IDX, ${cols.join(', ')}) ORDER BY T.IDX`;
}

/**
 * @param {MeshEnv} env
 * @returns {(req: Req, res: Res) => Promise<boolean>}
 */
export function createMlApi(env) {
  /** @type {Record<string, (req: Req, res: Res) => Promise<void>>} */
  const handlers = {
    'POST /api/ml/score': async (req, res) => {
      const b = await readBody(req);
      const key = String(b.model ?? '');
      const spec = Object.hasOwn(MODELS, key) ? MODELS[key] : null;
      if (!spec) return json(res, 400, { error: `Unknown model. Use one of: ${Object.keys(MODELS).join(', ')}` });
      const v = validateRows(spec, b.rows);
      if ('error' in v) return json(res, 400, { error: v.error });
      const c = connection(env);
      if (!c) return json(res, 503, { error: 'Snowflake is not configured: add MESH_SNOWFLAKE_HOST and MESH_PAT to .env.local' });
      /** @type {Record<string, { type: string; value: string }>} */
      const bindings = {};
      // Each row is (IDX, ...features): the index binds as an integer, features as REAL.
      const width = spec.features.length + 1;
      v.values.forEach((x, i) => (bindings[String(i + 1)] = i % width === 0 ? { type: 'FIXED', value: String(x) } : { type: 'REAL', value: String(x) }));
      const t0 = Date.now();
      const r = await fetch(`${c.base}/api/v2/statements`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${c.token}`,
          'X-Snowflake-Authorization-Token-Type': c.type,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'global-mesh-ml/1.0',
        },
        body: JSON.stringify({ statement: scoreSql(spec, v.n), bindings, timeout: 60, warehouse: env.MESH_WAREHOUSE, ...(c.role ? { role: c.role } : {}) }),
      });
      const body = /** @type {{ message?: string; statementHandle?: string; data?: (string | null)[][] }} */ (await r.json().catch(() => ({})));
      if (!r.ok) return json(res, r.status, { error: body.message ?? `Scoring failed (${r.status})` });
      const values = (body.data ?? []).map((row) => {
        const out = JSON.parse(String(row[1] ?? '{}'));
        // XGBClassifier PREDICT_PROBA -> output_feature_0/1 (P(class 1) is the last); regressor PREDICT -> output_feature_0.
        const keys = Object.keys(out).sort();
        return Number(out[keys[keys.length - 1]]);
      });
      json(res, 200, { model: spec.fqn, version: spec.version, values, queryId: body.statementHandle, ms: Date.now() - t0 });
    },
  };

  return async function handle(req, res) {
    const path = (req.url ?? '').split('?')[0];
    if (!path.startsWith('/api/ml/')) return false;
    const h = handlers[`${req.method} ${path}`];
    if (!h) {
      json(res, 404, { error: 'Not found' });
      return true;
    }
    try {
      await h(req, res);
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: String(/** @type {Error} */ (e)?.message ?? e) });
      else res.end();
    }
    return true;
  };
}
