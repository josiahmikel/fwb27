#!/usr/bin/env node
// Posts new release covers to Instagram (run by .github/workflows/instagram.yml).
// Usage: node scripts/instagram-post.mjs [--dry-run]
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadOverrides, applyOverrides, applySite, releaseKey, bare } from './overrides.mjs';
import { DEFAULT_INSTAGRAM } from './render.mjs';
import { DEFAULTS, decide, seed, buildCaption, signature, hasTwin } from '../site/admin/ig-rules.mjs';
import { makeApi } from './instagram/api.mjs';
import { seal, open } from './instagram/token.mjs';

const STATE = 'data/instagram-state.json';
const TOKEN = 'data/instagram-token.enc.json';
const readJson = async (file, fallback) => {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT' && fallback !== undefined) return fallback; throw e; }   // a damaged file stops the run: guessing could post twice
};

// the releases and queue settings as they are on disk right now
async function load(root) {
  const ov = await loadOverrides(root);
  const config = applySite(await readJson(path.join(root, 'config.json')), ov);
  const siteUrl = String(config.siteUrl).replace(/\/+$/, '') + '/';
  const { releases: automatic } = await readJson(path.join(root, 'site/data/releases.json'));
  const releases = applyOverrides(automatic, ov, new URL(siteUrl).pathname.replace(/\/+$/, ''))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const autopost = { ...DEFAULTS, ...ov.autopost, releases: ov.autopost?.releases || {} };
  const handles = {};
  for (const [k, v] of Object.entries({ ...DEFAULT_INSTAGRAM, ...(config.instagram || {}) })) if (v) handles[k.toLowerCase()] = String(v).replace(/^@/, '');
  return { siteUrl, releases, autopost, handles };
}

export async function runJob({ root, now = Date.now(), api, save, reachable, liveKeys, dryRun = false }) {
  const { siteUrl, releases, autopost, handles } = await load(root);

  let state = { seededAt: null, tokenRefreshedAt: null, posts: {}, ...(await readJson(path.join(root, STATE), {})) };
  const before = JSON.stringify(state);
  const stamp = () => new Date(now).toISOString();
  const pending = await fs.readFile(path.join(root, 'data/pending-upcs.txt'), 'utf8').catch(() => '');
  for (const [, upc] of pending.matchAll(/^(\d{12,14}|\d+)\s/gm)) state.posts['upc:' + bare(upc)] ||= { status: 'queued', at: stamp() };
  if (autopost.enabled) state = seed(releases, releases.map(releaseKey), state, now, autopost);
  for (const [key, c] of Object.entries(autopost.releases)) {
    const e = state.posts[key];
    if (!e || e.status === 'posted' || c.resolve?.action !== 'posted' || c.resolve.at === e.usedResolve) continue;
    const release = releases.find((r) => releaseKey(r) === key);
    state.posts[key] = { status: 'posted', at: stamp(), used: c.now, usedResolve: c.resolve.at, ...(release ? { sig: signature(release) } : {}) };
  }
  const result = { posted: [], held: [], failed: [] };
  if (!dryRun && JSON.stringify(state) !== before) await save(state, 'Instagram: update queue');

  let live;
  for (const release of releases) {
    const key = releaseKey(release), entry = state.posts[key];
    const d = decide({ release, key, autopost, entry, now, handles, twin: hasTwin(state.posts, key, release) });
    if (d.action === 'hold') result.held.push(key);
    if (d.action !== 'post' || !release.cover) continue;
    live ||= await liveKeys(siteUrl);
    if (!live.has(key)) continue;   // not deployed to the public site yet
    const image = new URL(release.cover, siteUrl).href;
    if (!(await reachable(image))) {   // e.g. a cover uploaded moments ago: try again next run, and say so
      const error = 'The cover cannot be downloaded.';
      if (!dryRun && entry?.error !== error) {
        state.posts[key] = { ...(entry || { status: 'queued', at: stamp() }), error };
        await save(state, 'Instagram: a cover is unavailable');
      }
      continue;
    }
    if (dryRun) { result.posted.push(key); continue; }

    const request = autopost.releases[key] || {};
    const record = (fields) => ({ ...fields, at: stamp(), used: request.now, usedResolve: request.resolve?.at });
    // error text is saved in a public repository: no titles or artists
    const clean = (m) => [release.title, release.artist].filter(Boolean).reduce((s, w) => s.replaceAll(w, '…'), String(m)).slice(0, 200);
    let container;
    try {
      container = await api.createContainer(image, buildCaption(autopost.caption, release, handles));
      await api.waitReady(container);
    } catch (e) {
      state.posts[key] = record({ status: 'failed', attempts: (entry?.attempts || 0) + 1, error: clean(e.message) });
      result.failed.push(key);
      await save(state, 'Instagram: a post failed');
      continue;
    }
    const marker = record({ status: 'posting', attempts: entry?.attempts || 0, sig: signature(release) });
    state.posts[key] = marker;
    await save(state, 'Instagram: posting');   // if this cannot be saved, nothing is published
    // saving also fetched the newest admin changes: Skip, a new time or Hide pressed meanwhile still counts
    const fresh = await load(root);
    const same = fresh.releases.find((r) => releaseKey(r) === key);
    if (!same || decide({ release: same, key, autopost: fresh.autopost, entry, now, handles, twin: hasTwin(state.posts, key, same) }).action !== 'post') {
      if (entry) state.posts[key] = entry; else delete state.posts[key];
      await save(state, 'Instagram: post cancelled');
      continue;
    }
    try {
      const mediaId = await api.publish(container);
      state.posts[key] = { ...marker, status: 'posted', mediaId };
      result.posted.push(key);
    } catch (e) {
      state.posts[key] = { ...marker, status: 'check', error: clean(e.message) };
      result.failed.push(key);
    }
    await save(state, 'Instagram: post result');
  }
  return result;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dryRun = process.argv.includes('--dry-run') || process.env.DRY_RUN === 'true';
  const sealed = await readJson(path.join(root, TOKEN), null);
  if (!sealed && !dryRun) { console.log('Instagram is not set up (no data/instagram-token.enc.json).'); return; }
  const key = process.env.IG_TOKEN_KEY;
  const token = dryRun ? '' : open(sealed, key);
  const api = dryRun ? null : makeApi({ token });

  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] }).toString();
  const push = (file, message) => {
    git('add', file);
    if (!git('status', '--porcelain', file).trim()) return;
    git('commit', '-m', message);
    for (let attempt = 1; ; attempt++) {
      try { git('pull', '--rebase', '--autostash'); git('push'); return; }
      catch (e) { if (attempt === 3) throw e; }
    }
  };
  const save = async (state, message) => {
    await fs.writeFile(path.join(root, STATE), JSON.stringify(state, null, 2) + '\n');
    push(STATE, message);
  };
  const reachable = async (url) => {
    try {
      const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(20000) });
      return r.ok && /^image\//.test(r.headers.get('content-type') || '');
    } catch { return false; }
  };

  const liveKeys = async (siteUrl) => {
    try {
      const get = async (file) => {
        const r = await fetch(`${siteUrl}data/${file}?_=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error(file + ' ' + r.status);
        return r.json();
      };
      const [list, ov] = await Promise.all([get('releases.json'), get('overrides.json')]);
      return new Set(applyOverrides(list.releases, ov).map(releaseKey));
    } catch (e) { console.log('Could not read the public site, so nothing posts this run: ' + e.message); return new Set(); }
  };

  const result = await runJob({ root, api, save, reachable, liveKeys, dryRun });
  console.log(`${dryRun ? 'Would post' : 'Posted'}: ${result.posted.join(', ') || 'nothing'}`);
  if (result.held.length) console.log(`Waiting for you on the admin page: ${result.held.join(', ')}`);
  if (result.failed.length) { console.log(`Failed: ${result.failed.join(', ')}`); process.exitCode = 1; }

  // the key lasts 60 days; renew it weekly (it must be at least a day old, so the first run only notes the date)
  if (!dryRun) {
    const state = await readJson(path.join(root, STATE), { seededAt: null, posts: {} });
    if (!state.tokenRefreshedAt) await save({ ...state, tokenRefreshedAt: new Date().toISOString() }, 'Instagram: key noted');
    else if (Date.now() - Date.parse(state.tokenRefreshedAt) > 7 * 864e5) {
      await fs.writeFile(path.join(root, TOKEN), JSON.stringify(seal(await api.refresh(), key)) + '\n');
      push(TOKEN, 'Instagram: renew key');
      await save({ ...state, tokenRefreshedAt: new Date().toISOString() }, 'Instagram: key renewed');
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
