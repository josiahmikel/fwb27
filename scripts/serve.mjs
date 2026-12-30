#!/usr/bin/env node
// Local server for the site (and its /admin/ page): node scripts/serve.mjs [port]
// It adds POST /api/sync, which the admin page's Sync button calls: it re-imports your catalog from the distributor
// and re-encrypts the upcoming releases. Only works on this computer (listens on 127.0.0.1).
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const port = Number(process.argv[2]) || 8091;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
let syncing = null;
const MAX = 12 * 1024 * 1024;
const body = (req) => new Promise((resolve, reject) => { let n = 0; const c = []; req.on('data', (d) => { n += d.length; if (n > MAX) { reject(new Error('too big')); req.destroy(); } else c.push(d); }); req.on('end', () => resolve(Buffer.concat(c).toString())); req.on('error', reject); });
const local = (req) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '') && (!req.headers.origin || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.origin));
const json = (res, code, obj) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(obj));

const run = (script, args = []) => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { cwd: ROOT });
  let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(out.trim().split('\n').pop() || `${script} failed`))));
});
async function sync() {
  await run('distributor-import.mjs');
  await run('update.mjs', ['--offline']);   // re-renders from saved data and re-encrypts site/admin/upcoming.json
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/') && !local(req)) { json(res, 403, { error: 'local only' }); return; }
  if (url.pathname === '/api/save' && req.method === 'POST') {
    // admin page "Save": the whole data/overrides.json, then rebuild the site from it
    try {
      const ov = JSON.parse(await body(req));
      if (!ov || typeof ov !== 'object' || Array.isArray(ov)) throw new Error('bad data');
      await fs.writeFile(path.join(ROOT, 'data', 'overrides.json'), JSON.stringify(ov, null, 2) + '\n');
      await run('update.mjs', ['--offline']);
      json(res, 200, { ok: true });
    } catch (e) { json(res, 500, { error: e.message }); }
    return;
  }
  if (url.pathname === '/api/upload' && req.method === 'POST') {
    // admin page cover upload: { name, data: "data:image/jpeg;base64,..." } -> site/covers/<name>.jpg
    try {
      const { name, data } = JSON.parse(await body(req));
      const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(data || '');
      if (!m) throw new Error('not an image');
      const file = `${String(name || 'cover').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'cover'}-${Date.now().toString(36)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      await fs.mkdir(path.join(SITE, 'covers'), { recursive: true });
      await fs.writeFile(path.join(SITE, 'covers', file), Buffer.from(m[2], 'base64'));
      json(res, 200, { path: 'covers/' + file });
    } catch (e) { json(res, 400, { error: e.message }); }
    return;
  }
  if (url.pathname === '/api/ping') { json(res, 200, { ok: true }); return; }
  if (url.pathname === '/api/sync') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    try { syncing ||= sync().finally(() => (syncing = null)); await syncing; res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}'); }
    catch (e) { res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: e.message })); }
    return;
  }
  let file = path.join(SITE, decodeURIComponent(url.pathname));
  if (!file.startsWith(SITE)) { res.writeHead(403).end(); return; }
  try { if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html'); const body = await fs.readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body); }
  catch { res.writeHead(404).end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/  (admin: /admin/)`));
