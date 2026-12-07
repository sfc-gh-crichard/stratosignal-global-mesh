// @ts-check
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { createMeshApi } from './meshApi.mjs';
import { createMlApi } from './mlApi.mjs';
import { STAMP_FILE } from './buildStamp.mjs';

/**
 * Production server for Snowflake App Runtime: one process serves the built frontend (dist/) and the Ask Mesh API on
 * the port the runtime provides. Node built-ins only, so node_modules can be removed after the build.
 */
const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT ?? 8080);
/** Written by the Vite build (vite.config.ts); dist/ is fixed for the life of the process. */
const stamp = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, STAMP_FILE), 'utf8'));
  } catch {
    return null;
  }
})();
const mesh = createMeshApi(process.env, { stamp: () => stamp });
const ml = createMlApi(process.env);
/** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
const api = async (req, res) => (await mesh(req, res)) || ml(req, res);
const gzip = promisify(zlib.gzip);

/** @type {Record<string, string>} */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.svg', '.wasm', '.txt']);

/** @typedef {{ etag: string; raw: Buffer; gz: Buffer | null }} Entry */
/** @type {Map<string, Entry>} */
const cache = new Map();

/** @param {string} urlPath */
function resolve(urlPath) {
  try {
    const file = path.join(root, decodeURIComponent(urlPath));
    return file.startsWith(root) || file === root.slice(0, -1) ? file : null;
  } catch {
    return null;
  }
}

/** @param {string} file */
async function stat(file) {
  const s = await fs.promises.stat(file).catch(() => null);
  return s?.isFile() ? s : null;
}

/**
 * Files are read and gzipped once, then kept in memory; dist/ doesn't change while the app runs.
 * @param {string} file
 * @param {fs.Stats} s
 * @returns {Promise<Entry>}
 */
async function load(file, s) {
  const etag = `"${s.size.toString(16)}-${Math.floor(s.mtimeMs).toString(16)}"`;
  const hit = cache.get(file);
  if (hit?.etag === etag) return hit;
  const raw = await fs.promises.readFile(file);
  const gz = COMPRESSIBLE.has(path.extname(file)) && raw.length > 1024 ? await gzip(raw, { level: 6 }) : null;
  const entry = { etag, raw, gz };
  cache.set(file, entry);
  return entry;
}

/** @param {string} urlPath @param {string} file */
function cacheControl(urlPath, file) {
  if (urlPath.startsWith('/assets/')) return 'public, max-age=31536000, immutable'; // content-hashed by Vite
  if (file.endsWith('.html')) return 'no-cache';
  return 'public, max-age=3600';
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
async function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const urlPath = (req.url ?? '/').split('?')[0];
  let file = resolve(urlPath);
  let s = file ? await stat(file) : null;
  // Client-side routes (no file extension) get the SPA shell.
  if (!s && !path.extname(urlPath)) {
    file = path.join(root, 'index.html');
    s = await stat(file);
  }
  if (!file || !s) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }
  const entry = await load(file, s);
  /** @type {http.OutgoingHttpHeaders} */
  const headers = {
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Cache-Control': cacheControl(urlPath, file),
    ETag: entry.etag,
    Vary: 'Accept-Encoding',
    'X-Content-Type-Options': 'nosniff',
  };
  if (req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, headers).end();
    return;
  }
  const useGzip = entry.gz !== null && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const body = useGzip && entry.gz ? entry.gz : entry.raw;
  if (useGzip) headers['Content-Encoding'] = 'gzip';
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = http.createServer((req, res) => {
  const t0 = Date.now();
  const urlPath = (req.url ?? '').split('?')[0];
  // Request metadata only: never bodies, prompts or results (logs land in the account's event table).
  if (urlPath.startsWith('/api/')) res.on('finish', () => console.log(`${req.method} ${urlPath} ${res.statusCode} ${Date.now() - t0}ms`));
  api(req, res)
    .then((handled) => (handled ? undefined : serveStatic(req, res)))
    .catch((e) => {
      console.error(`${req.method} ${urlPath} failed: ${e instanceof Error ? e.message : e}`);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Internal error');
      else res.end();
    });
});

if (!fs.existsSync(path.join(root, 'index.html'))) console.error(`dist/index.html not found under ${root}: run npm run build first`);

server.listen(port, '0.0.0.0', () => console.log(`Constellation Intelligence listening on 0.0.0.0:${port}`));

for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT'])) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
