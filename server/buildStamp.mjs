// @ts-check
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Content hash of everything that ships in the app, so the local dev server and the hosted App Runtime build can be
 * compared at a glance (/api/mesh/health and the sidebar chip). Same inputs -> same stamp, whatever the machine.
 * Only files that app.yml uploads are hashed; scripts/, docs and local run files are excluded on both sides.
 */
const DIRS = ['src', 'server', 'public'];
const FILES = ['index.html', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json', 'app.yml'];
const SKIP = /(^|\/)(\.DS_Store|node_modules)(\/|$)/;

/** @param {string} dir @param {string} rootDir @param {string[]} out */
function walk(dir, rootDir, out) {
  const abs = path.join(rootDir, dir);
  if (!fs.existsSync(abs)) return;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (SKIP.test(rel)) continue;
    if (e.isDirectory()) walk(rel, rootDir, out);
    else if (e.isFile()) out.push(rel);
  }
}

/**
 * @param {string} rootDir project root
 * @returns {{ stamp: string; files: number }}
 */
export function computeStamp(rootDir) {
  /** @type {string[]} */
  const files = [];
  for (const d of DIRS) walk(d, rootDir, files);
  for (const f of FILES) if (fs.existsSync(path.join(rootDir, f))) files.push(f);
  files.sort();
  const h = crypto.createHash('sha256');
  for (const f of files) {
    h.update(f);
    h.update('\0');
    // Normalise line endings so a Windows checkout of the GitHub repo hashes the same.
    const buf = fs.readFileSync(path.join(rootDir, f));
    h.update(/\.(png|jpe?g|webp|ico|woff2?|wasm)$/i.test(f) ? buf : buf.toString('utf8').replace(/\r\n/g, '\n'));
    h.update('\0');
  }
  return { stamp: h.digest('hex').slice(0, 12), files: files.length };
}

export const STAMP_FILE = 'build-stamp.json';
