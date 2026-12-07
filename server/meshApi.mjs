// @ts-check
import fs from 'node:fs';

/**
 * Ask Mesh server-side API, shared by the Vite dev server (server/meshProxy.ts) and the production server
 * (server/prod.mjs). The browser only ever talks to same-origin /api/mesh/*; the Snowflake credential stays here.
 *
 * On Snowflake App Runtime the container's OAuth token (/snowflake/session/token) is used against SNOWFLAKE_HOST,
 * so every call runs as the app's owner role. Locally, a role-restricted PAT from .env.local is used instead.
 *
 * @typedef {import('node:http').IncomingMessage} Req
 * @typedef {import('node:http').ServerResponse} Res
 *
 * @typedef {object} MeshEnv
 * @property {string} [MESH_SNOWFLAKE_HOST]
 * @property {string} [MESH_PAT]
 * @property {string} [MESH_AGENT_DATABASE]
 * @property {string} [MESH_AGENT_SCHEMA]
 * @property {string} [MESH_AGENT_NAME]
 * @property {string} [MESH_ROLE]
 * @property {string} [MESH_WAREHOUSE]
 * @property {string} [SNOWFLAKE_HOST]
 * @property {string} [SNOWFLAKE_PORT]
 * @property {string} [SNOWFLAKE_PROTOCOL]
 * @property {string} [SNOWFLAKE_ACCOUNT]
 *
 * @typedef {object} Connection
 * @property {string} base
 * @property {string} token
 * @property {string} type
 * @property {'sar' | 'local'} runtime
 * @property {string | undefined} role
 */

const SPCS_TOKEN = '/snowflake/session/token';

/**
 * @param {MeshEnv} env
 * @returns {Connection | null}
 */
function connection(env) {
  if (env.SNOWFLAKE_HOST && fs.existsSync(SPCS_TOKEN)) {
    // The token rotates, so read it on every call. It is only valid against SNOWFLAKE_HOST, and no role is sent:
    // the session runs as the service's owner role.
    const protocol = env.SNOWFLAKE_PROTOCOL || 'https';
    const port = env.SNOWFLAKE_PORT && !(protocol === 'https' && env.SNOWFLAKE_PORT === '443') ? `:${env.SNOWFLAKE_PORT}` : '';
    return {
      base: `${protocol}://${env.SNOWFLAKE_HOST}${port}`,
      token: fs.readFileSync(SPCS_TOKEN, 'utf8').trim(),
      type: 'OAUTH',
      runtime: 'sar',
      role: undefined,
    };
  }
  if (env.MESH_SNOWFLAKE_HOST && env.MESH_PAT) {
    return { base: `https://${env.MESH_SNOWFLAKE_HOST}`, token: env.MESH_PAT, type: 'PROGRAMMATIC_ACCESS_TOKEN', runtime: 'local', role: env.MESH_ROLE };
  }
  return null;
}

/**
 * @param {Req} req
 * @param {number} [limit]
 * @returns {Promise<Record<string, unknown>>}
 */
async function readBody(req, limit = 2_000_000) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('Request too large');
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/**
 * @param {Res} res
 * @param {number} status
 * @param {unknown} body
 */
function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/**
 * @param {Req} req
 * @param {string} name
 */
function header(req, name) {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[0] : v) ?? null;
}

// Mirrors convertCell in src/mesh/agentClient.ts.
/**
 * SQL API JSON cells are strings; DATE is epoch days and TIMESTAMP_* is epoch seconds, so convert to ISO.
 * @param {unknown} v
 * @param {string} [type]
 */
function convertCell(v, type = '') {
  if (v === null || v === undefined) return null;
  const s = String(v);
  if (/fixed|real|float|number|decimal|int/i.test(type)) return Number(s);
  if (/^date$/i.test(type) && /^-?\d+$/.test(s)) return new Date(Number(s) * 86400000).toISOString().slice(0, 10);
  if (/^timestamp/i.test(type) && /^-?\d+(\.\d+)?(\s|$)/.test(s)) return new Date(parseFloat(s) * 1000).toISOString().replace('.000Z', 'Z');
  if (/boolean/i.test(type)) return s === 'true' || s === '1';
  return s;
}

/**
 * Only single, read-only statements may be re-run from the dashboard (the app's role is read-only as well).
 * @param {string} sql
 */
export function isReadOnlySql(sql) {
  const s = sql.trim().replace(/;\s*$/, '');
  if (!/^(select|with)\b/i.test(s)) return false;
  if (s.includes(';')) return false;
  return !/\b(insert|update|delete|merge|create|alter|drop|truncate|grant|revoke|call|put|get|copy|execute)\b/i.test(s.replace(/'[^']*'/g, "''"));
}

/**
 * Returns a request handler that serves /api/mesh/* and resolves to false for any other path.
 * @param {MeshEnv} env
 * @param {{ stamp?: () => { stamp: string; files: number; builtAt?: string } | null }} [opts] build stamp provider
 * @returns {(req: Req, res: Res) => Promise<boolean>}
 */
export function createMeshApi(env, opts = {}) {
  const agentFqn = `${env.MESH_AGENT_DATABASE}.${env.MESH_AGENT_SCHEMA}.${env.MESH_AGENT_NAME}`;
  const agentPath = `/api/v2/databases/${env.MESH_AGENT_DATABASE}/schemas/${env.MESH_AGENT_SCHEMA}/agents/${env.MESH_AGENT_NAME}:run`;

  /**
   * @param {string} path
   * @param {{ method: string; body?: unknown; accept?: string; signal?: AbortSignal }} init
   */
  const sfFetch = (path, init) => {
    const c = connection(env);
    if (!c) throw new Error('Ask Mesh is not configured: add MESH_SNOWFLAKE_HOST and MESH_PAT to .env.local');
    return fetch(`${c.base}${path}`, {
      method: init.method,
      signal: init.signal,
      headers: {
        Authorization: `Bearer ${c.token}`,
        'X-Snowflake-Authorization-Token-Type': c.type,
        'Content-Type': 'application/json',
        Accept: init.accept ?? 'application/json',
        'User-Agent': 'global-mesh-ask-mesh/1.0',
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  };

  /** SQL API body fields shared by every statement; the role is only sent locally (PAT). */
  const statementContext = () => {
    const role = connection(env)?.role;
    return { warehouse: env.MESH_WAREHOUSE, ...(role ? { role } : {}) };
  };

  /** @type {Record<string, (req: Req, res: Res) => Promise<void>>} */
  const handlers = {
    'GET /api/mesh/health': async (req, res) => {
      const c = connection(env);
      json(res, 200, {
        configured: Boolean(c),
        agent: agentFqn,
        account: env.SNOWFLAKE_ACCOUNT ?? env.MESH_SNOWFLAKE_HOST?.split('.')[0] ?? null,
        role: c?.role ?? null,
        runtime: c?.runtime ?? null,
        // Set by Snowflake on every ingress request to a deployed app; null locally.
        user: header(req, 'sf-context-current-user'),
        build: opts.stamp?.() ?? null,
      });
    },

    // Resumes the agent's warehouse when the app loads so the first answer doesn't wait for it.
    'POST /api/mesh/warm': async (_req, res) => {
      const t0 = Date.now();
      const r = await sfFetch('/api/v2/statements', { method: 'POST', body: { statement: 'SELECT 1', timeout: 30, ...statementContext() } });
      json(res, r.ok ? 200 : r.status, { ok: r.ok, ms: Date.now() - t0 });
    },

    'POST /api/mesh/thread': async (_req, res) => {
      const r = await sfFetch('/api/v2/cortex/threads', { method: 'POST', body: { origin_application: 'global_mesh' } });
      const body = /** @type {{ thread_id?: number; message?: string }} */ (await r.json().catch(() => ({})));
      json(res, r.status, r.ok ? { thread_id: body.thread_id } : { error: body.message ?? `Thread create failed (${r.status})` });
    },

    'POST /api/mesh/chat': async (req, res) => {
      const b = await readBody(req);
      const text = String(b.text ?? '').slice(0, 60_000);
      if (!text) return json(res, 400, { error: 'Empty message' });
      /** @type {Record<string, unknown>} */
      const payload = { messages: [{ role: 'user', content: [{ type: 'text', text }] }], stream: true };
      if (b.thread_id) {
        payload.thread_id = Number(b.thread_id);
        payload.parent_message_id = Number(b.parent_message_id ?? 0);
      }
      const ctrl = new AbortController();
      res.on('close', () => ctrl.abort());
      /** @type {Response} */
      let upstream;
      try {
        upstream = await sfFetch(agentPath, { method: 'POST', body: payload, accept: 'text/event-stream', signal: ctrl.signal });
      } catch (e) {
        return json(res, 502, { error: String(/** @type {Error} */ (e).message) });
      }
      if (!upstream.ok || !upstream.body) {
        const t = await upstream.text().catch(() => '');
        return json(res, upstream.status, { error: t.slice(0, 1000) || `Agent call failed (${upstream.status})` });
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      try {
        for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (upstream.body))) res.write(chunk);
      } catch {
        /* client went away */
      }
      res.end();
    },

    'POST /api/mesh/sql': async (req, res) => {
      const b = await readBody(req);
      const sql = String(b.sql ?? '');
      if (!isReadOnlySql(sql)) return json(res, 400, { error: 'Only a single read-only SELECT/WITH statement can be refreshed.' });
      const r = await sfFetch('/api/v2/statements', {
        method: 'POST',
        body: { statement: sql, timeout: 90, database: env.MESH_AGENT_DATABASE, ...statementContext() },
      });
      const body = /** @type {{ message?: string; statementHandle?: string; data?: (string | null)[][]; resultSetMetaData?: { rowType?: { name: string; type: string }[] } }} */ (
        await r.json().catch(() => ({}))
      );
      if (!r.ok) return json(res, r.status, { error: body.message ?? `SQL failed (${r.status})` });
      const rowType = body.resultSetMetaData?.rowType ?? [];
      const cols = rowType.map((c) => c.name);
      const types = rowType.map((c) => c.type);
      const rows = (body.data ?? []).slice(0, 5000).map((row) => Object.fromEntries(row.map((v, i) => [cols[i], convertCell(v, types[i])])));
      json(res, 200, { columns: cols, rows, queryId: body.statementHandle, refreshedAt: new Date().toISOString() });
    },

    'POST /api/mesh/summarize': async (req, res) => {
      const b = await readBody(req);
      const prompt = String(b.prompt ?? '').slice(0, 40_000);
      if (!prompt) return json(res, 400, { error: 'Empty prompt' });
      const r = await sfFetch('/api/v2/cortex/inference:complete', {
        method: 'POST',
        accept: 'application/json, text/event-stream',
        body: { model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: prompt }], max_tokens: 700, stream: false },
      });
      const raw = await r.text();
      if (!r.ok) return json(res, r.status, { error: raw.slice(0, 600) });
      let text = '';
      try {
        const body = JSON.parse(raw);
        text = body.choices?.[0]?.message?.content ?? body.choices?.[0]?.messages ?? '';
      } catch {
        // Some deployments stream even when asked not to: concatenate the deltas.
        for (const line of raw.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          try {
            const d = JSON.parse(line.slice(6));
            text += d.choices?.[0]?.delta?.content ?? '';
          } catch {
            /* ignore keep-alives */
          }
        }
      }
      json(res, 200, { text });
    },
  };

  return async function handle(req, res) {
    const path = (req.url ?? '').split('?')[0];
    if (!path.startsWith('/api/mesh/')) return false;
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
