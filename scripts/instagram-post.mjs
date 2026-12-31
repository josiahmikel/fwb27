#!/usr/bin/env node
// Posts new release covers to Instagram (run by .github/workflows/instagram.yml).
// Usage: node scripts/instagram-post.mjs [--dry-run]
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadOverrides, applyOverrides, applySite, releaseKey, bare } from './overrides.mjs';
import { DEFAULT_INSTAGRAM } from './render.mjs';
import { DEFAULTS, decide, seed, buildCaption, signature, hasTwin, framePath, decideOwn } from '../site/admin/ig-rules.mjs';
import { lock, unlock, unlockBytes } from '../site/admin/ig-crypto.mjs';
import { fetchVideo } from '../site/admin/ig-video.mjs';
import { makeApi } from './instagram/api.mjs';
import { seal, open } from './instagram/token.mjs';

const STATE = 'data/instagram-state.json';
const TOKEN = 'data/instagram-token.enc.json';
const PLANNER = 'data/planner.enc.json';
const FEED = 'data/ig-feed.enc.json';
const FEED_STALE = 24 * 36e5;   // Instagram's picture links stop working after a few days
const EARLY = 30 * 60e3;   // an own picture goes up this long before its time, so the post is on time

// the owner's posts and replacements; locked means they exist but cannot be read here
async function loadPlanner(root, password) {
  const file = await readJson(path.join(root, PLANNER), null);
  const empty = { posts: {}, replaced: {}, replacedKeys: [], locked: false };
  if (!file) return empty;
  try {
    const open = await unlock(file, password || '');
    return { ...empty, ...open, replacedKeys: Object.keys(open.replaced || {}) };
  } catch { return { ...empty, replacedKeys: file.replacedKeys || [], locked: true }; }
}
const ownFile = (image) => 'ig-own/' + path.basename(image, '.json') + '.jpg';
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

export async function runJob({ root, now = Date.now(), api, save, reachable, liveKeys, password, deploy = async () => {}, pause, rawUrl, publishFile = async () => {}, video = fetchVideo, dryRun = false }) {
  const { siteUrl, releases, autopost, handles } = await load(root);
  const planner = await loadPlanner(root, password);

  let state = { seededAt: null, posts: {}, ...(await readJson(path.join(root, STATE), {})) };
  const before = JSON.stringify(state);
  const stamp = () => new Date(now).toISOString();
  if (planner.locked) state.locked = true; else delete state.locked;
  const pending = await fs.readFile(path.join(root, 'data/pending-upcs.txt'), 'utf8').catch(() => '');
  for (const [, upc] of pending.matchAll(/^(\d{12,14}|\d+)\s/gm)) state.posts['upc:' + bare(upc)] ||= { status: 'queued', at: stamp() };
  if (autopost.enabled) state = seed(releases, releases.map(releaseKey), state, now, autopost);
  const marks = [...Object.entries(autopost.releases), ...Object.entries(planner.posts)];
  for (const [key, c] of marks) {
    const e = state.posts[key];
    if (!e || e.status === 'posted' || c.resolve?.action !== 'posted' || c.resolve.at === e.usedResolve) continue;
    const release = releases.find((r) => releaseKey(r) === key);
    state.posts[key] = { status: 'posted', at: stamp(), used: c.now, usedResolve: c.resolve.at, ...(release ? { sig: signature(release) } : {}) };
  }
  const result = { posted: [], held: [], failed: [] };
  if (!dryRun && JSON.stringify(state) !== before) await save(state, 'Instagram: update queue');

  // the owner's picture is put on the site shortly before it is needed, never sooner
  const needed = new Set();
  let asked = false, deploying = false;
  const askDeploy = async () => {
    if (asked) return;
    asked = true;
    try { await deploy(); deploying = true; } catch (e) { console.log('Could not start a site deploy; trying again next run: ' + e.message); }
  };
  // Returns public addresses once all can be downloaded, otherwise []. GitHub serves a saved file at once (direct);
  // the website needs a deploy, which with wait is stayed for.
  const putUp = async (images, wait, direct = true) => {
    const urls = [], raw = [];
    const online = async (list) => { for (const url of list) if (!(await reachable(url))) return false; return true; };
    try {
      for (const image of images) {   // every picture first, so one deploy carries them all
        const file = 'site/' + ownFile(image), full = path.join(root, file);
        needed.add(path.basename(file));
        urls.push(new URL(ownFile(image), siteUrl).href);
        if (rawUrl) raw.push(rawUrl(file));
        let there = true;
        try { await fs.access(full); } catch { there = false; }
        if (there) continue;
        const bytes = await unlockBytes(await readJson(path.join(root, image)), password);
        if (dryRun) continue;
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, bytes);
        await publishFile(file);
      }
      if (direct && rawUrl && !dryRun && await online(raw)) return raw;
      if (await online(urls)) return urls;
      if (dryRun) return [];
      await askDeploy();
      for (let i = 0; wait && pause && deploying && i < 20; i++) {
        await pause(15000);
        if (await online(urls)) return urls;
      }
    } catch (e) { console.log('Could not prepare a picture: ' + e.message); }
    return [];
  };

  // if Instagram will not take GitHub's address, the same pictures are offered from the website
  const fromPictures = async (images, urls, make) => {
    try {
      const container = await make(urls);
      await api.waitReady(container);
      return container;
    } catch (e) {
      if (!rawUrl || !urls[0].startsWith(rawUrl(''))) throw e;
      console.log('Instagram would not take the picture from GitHub; trying the website.');
      const other = await putUp(images, true, false);
      if (!other.length) throw e;
      return make(other);
    }
  };

  // one post: container, marker saved, a last look at what the owner wants now, publish
  const publishOne = async ({ key, image, make = () => api.createContainer(image, caption), caption, request, entry, sig, secrets, stillWanted }) => {
    const record = (fields) => ({ ...fields, at: stamp(), used: request.now, usedResolve: request.resolve?.at });
    // error text is saved in a public repository: no titles, artists or captions
    const clean = (m) => secrets.filter(Boolean).reduce((s, w) => s.replaceAll(w, '…'), String(m)).slice(0, 200);
    let container;
    try {
      container = await make();
      await api.waitReady(container);
    } catch (e) {
      state.posts[key] = record({ status: 'failed', attempts: (entry?.attempts || 0) + 1, error: clean(e.message) });
      result.failed.push(key);
      await save(state, 'Instagram: a post failed');
      return;
    }
    const marker = record({ status: 'posting', attempts: entry?.attempts || 0, ...(sig ? { sig } : {}) });
    state.posts[key] = marker;
    await save(state, 'Instagram: posting');   // if this cannot be saved, nothing is published
    if (!(await stillWanted())) {   // saving also fetched the newest admin changes
      if (entry) state.posts[key] = entry; else delete state.posts[key];
      await save(state, 'Instagram: post cancelled');
      return;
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
  };
  const unavailable = async (key, entry) => {
    const error = 'The cover or picture cannot be downloaded yet.';
    if (dryRun || entry?.error === error) return;
    state.posts[key] = { ...(entry || { status: 'queued', at: stamp() }), error };
    await save(state, 'Instagram: a picture is not ready');
  };

  let live;
  for (const release of releases) {
    const key = releaseKey(release), entry = state.posts[key];
    const d = decide({ release, key, autopost, entry, now, handles, twin: hasTwin(state.posts, key, release) });
    if (d.action === 'hold') result.held.push(key);
    if (d.action !== 'post') continue;
    if (planner.locked && planner.replacedKeys.includes(key)) { result.held.push(key); continue; }   // never the original in its place
    const mine = planner.replaced[key] || {};
    if (!release.cover && !mine.image) continue;
    live ||= await liveKeys(siteUrl);
    if (!live.has(key)) continue;   // not deployed to the public site yet
    let image = mine.image ? (await putUp([mine.image], true))[0] || '' : new URL(framePath(release.cover), siteUrl).href;
    if (!mine.image && !(await reachable(image))) image = '';
    if (!image) { await unavailable(key, entry); continue; }
    if (dryRun) { result.posted.push(key); continue; }
    await publishOne({
      key, image, entry, request: autopost.releases[key] || {}, sig: signature(release),
      make: () => (mine.image
        ? fromPictures([mine.image], [image], ([url]) => api.createContainer(url, mine.caption || buildCaption(autopost.caption, release, handles)))
        : api.createContainer(image, mine.caption || buildCaption(autopost.caption, release, handles))),
      caption: mine.caption || buildCaption(autopost.caption, release, handles),
      secrets: [release.title, release.artist, mine.caption],
      stillWanted: async () => {
        const fresh = await load(root), plan = await loadPlanner(root, password);
        const same = fresh.releases.find((r) => releaseKey(r) === key);
        return Boolean(same) && JSON.stringify(plan.replaced[key] || {}) === JSON.stringify(mine)
          && decide({ release: same, key, autopost: fresh.autopost, entry, now, handles, twin: hasTwin(state.posts, key, same) }).action === 'post';
      },
    });
  }

  for (const [key, post] of Object.entries(planner.posts)) {
    const entry = state.posts[key];
    const d = decideOwn({ post, entry, now });
    if (d.action === 'hold') result.held.push(key);
    const soon = !post.video && d.action === 'wait' && d.due - now <= EARLY;
    if (d.action !== 'post' && !soon) continue;
    const pictures = post.video ? [] : post.images || [post.image];
    const urls = pictures.length ? await putUp(pictures, !soon) : [];
    if (soon) continue;
    const image = urls[0] || '', tagsOf = (i) => post.tags?.[pictures[i]];
    if (urls.length < pictures.length) { await unavailable(key, entry); continue; }
    if (dryRun) { result.posted.push(key); continue; }
    await publishOne({
      key, image, entry, request: post, caption: post.caption || '', secrets: [post.caption, post.video, ...(post.collaborators || []), ...Object.values(post.tags || {}).flat().map((t) => t.username)],
      make: async () => {
        if (post.video) return api.createVideo(await video(post.video), post.caption || '', post.collaborators);
        return fromPictures(pictures, urls, (list) => (list.length > 1
          ? api.createCarousel(list.map((url, i) => ({ url, tags: tagsOf(i) })), post.caption || '', post.collaborators)
          : api.createContainer(list[0], post.caption || '', post.collaborators, tagsOf(0))));
      },
      stillWanted: async () => {
        const again = (await loadPlanner(root, password)).posts[key];
        return Boolean(again) && again.caption === post.caption && again.image === post.image && again.video === post.video && String(again.collaborators) === String(post.collaborators) && JSON.stringify([again.images, again.tags]) === JSON.stringify([post.images, post.tags]) && decideOwn({ post: again, entry, now }).action === 'post';
      },
    });
  }

  // take down own pictures that have gone out, or are no longer about to
  if (!dryRun && !planner.locked) {
    for (const [key, item] of [...Object.entries(planner.posts), ...Object.entries(planner.replaced)]) {
      if (state.posts[key]?.status === 'posted') for (const picture of item.images || (item.image ? [item.image] : [])) needed.delete(path.basename(ownFile(picture)));
    }
    let removed = false;
    for (const name of await fs.readdir(path.join(root, 'site/ig-own')).catch(() => [])) {
      if (needed.has(name)) continue;
      await fs.rm(path.join(root, 'site/ig-own', name));
      await publishFile('site/ig-own/' + name);
      removed = true;
    }
    asked = false;   // an earlier deploy may have been for putting this very picture up
    if (removed) await askDeploy();
  }
  return result;
}

// what is on the profile, saved for the admin calendar. Locked: a post deleted on Instagram must not stay readable in the history.
export async function syncFeed({ root, now = Date.now(), api, password, publishFile }) {
  if (!password) return;
  const old = await readJson(path.join(root, FEED), null).then((f) => f && unlock(f, password)).catch(() => null);
  const fresh = old?.named && now - Date.parse(old.fetchedAt) < FEED_STALE;
  const posts = await api.recent({ known: new Map(fresh ? old.posts.map((p) => [p.id, p]) : []) });
  console.log(`Feed: ${posts.length} posts on the profile, ${posts.filter((p) => p.reel).length} videos (${posts.filter((p) => p.video).length} with a file)`);
  const key = (list) => JSON.stringify(list.map((p) => [p.id, p.caption, Boolean(p.video), Boolean(p.reel), p.names]));
  if (fresh && key(old.posts) === key(posts)) return;
  await fs.writeFile(path.join(root, FEED), JSON.stringify(await lock({ fetchedAt: new Date(now).toISOString(), named: true, posts }, password)) + '\n');
  await publishFile(FEED);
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
    git('add', '-A', '--', file);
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

  const publishFile = async (file) => push(file, 'Instagram: picture');
  const deploy = async () => { execFileSync('gh', ['workflow', 'run', 'update.yml', '--ref', 'main'], { cwd: root, stdio: 'inherit' }); };
  const result = await runJob({ root, api, save, reachable, liveKeys, publishFile, deploy, pause: (ms) => new Promise((r) => setTimeout(r, ms)), rawUrl: process.env.GITHUB_REPOSITORY && ((file) => `https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/main/${file}`), password: process.env.ADMIN_PASSWORD, dryRun });
  console.log(`${dryRun ? 'Would post' : 'Posted'}: ${result.posted.join(', ') || 'nothing'}`);
  if (result.held.length) console.log(`Waiting for you on the admin page: ${result.held.join(', ')}`);
  if (result.failed.length) { console.log(`Failed: ${result.failed.join(', ')}`); process.exitCode = 1; }
  if (!dryRun) {
    try { await syncFeed({ root, api, password: process.env.ADMIN_PASSWORD, publishFile: (file) => push(file, 'Instagram: feed') }); }
    catch (e) { console.log('Could not read the Instagram feed: ' + e.message); }
  }

}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
