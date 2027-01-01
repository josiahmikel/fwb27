// Hand edits made on the admin page, kept in data/overrides.json (public-safe: only things already shown on the site).
// The automatic update never touches this file, and applies it last, so a fix survives every daily/hourly run.
//
// {
//   "site":     { siteTitle, siteUrl, footerName, instagramUrl, contactEmail, slots, spin, instagram: { "artist name": "handle" } },
//   "artists":  [ "name to watch for new releases", ... ],
//   "added":    [ { id: "m-...", title, artist, type, date, cover, tracks: [...], links: {...} } ],     // releases added by hand
//   "order":    [ "upc:...", ... ],          // the carousel/grid order you arranged; releases not listed (new ones) go first by date
//   "stopWatching": [ "artist name", ... ],  // artists we no longer look for new releases from
//   "unhide":   [ "entry of config.hide", ... ],
//   "releases": {   // each may also hold videos: [{ title, url }]  (YouTube) "upc:<barcode>" | "id:<id>": { hidden, title, artist, type, date, cover, genre, tracks: [...], links: { store: url | null }, customLinks: [{ name, url }] } }
// }
import fs from 'node:fs/promises';
import path from 'node:path';

export const bare = (u) => String(u || '').replace(/^0+/, '');
export const releaseKey = (r) => (r.upc && bare(r.upc) ? `upc:${bare(r.upc)}` : `id:${r.id}`);

export async function loadOverrides(root) {
  try {
    const o = JSON.parse(await fs.readFile(path.join(root, 'data', 'overrides.json'), 'utf8'));
    return { site: {}, artists: [], added: [], releases: {}, order: [], stopWatching: [], unhide: [], ...o };
  } catch { return { site: {}, artists: [], added: [], releases: {}, order: [], stopWatching: [], unhide: [] }; }
}

export const youtubeId = (v) => { const m = String(v || '').trim().match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/) || String(v || '').trim().match(/^([\w-]{11})$/); return m ? m[1] : ''; };
const clean = (s) => (typeof s === 'string' ? s.trim() : s);
let BASE = '';   // path the site is served from (e.g. /fwb27 on github.io/fwb27, empty on a custom domain)
const coverPath = (c) => (typeof c === 'string' && /^covers\//.test(c) ? BASE + '/' + c : c);

// The effective release list: the automatic one with the hand edits laid over it.
export function applyOverrides(list, ov, basePath = '') {
  BASE = basePath;
  const edits = ov.releases || {};
  const base = [...list];
  for (const a of ov.added || []) base.push({ source: 'manual', links: {}, firstSeen: a.date, ...a });
  const out = [];
  for (const r of base) {
    const o = edits[releaseKey(r)] || edits['id:' + r.id];
    let x = { ...r, links: { ...(r.links || {}) } };
    if (o) {
      if (o.hidden) continue;
      for (const k of ['title', 'artist', 'type', 'date', 'genre']) if (typeof o[k] === 'string' && clean(o[k])) x[k] = clean(o[k]);
      if (o.artist) x.artists = [clean(o.artist)];
      if (o.cover) x.cover = coverPath(clean(o.cover));
      if (/^#[0-9a-f]{6}$/i.test(o.accent || '')) x.accent = o.accent;
      if (o.noPreviews) { delete x.previews; delete x.durations; }
      if (Array.isArray(o.tracks)) {
        const titles = o.tracks.map((t) => clean(typeof t === 'string' ? t : t?.title)).filter(Boolean);
        if (titles.length !== (x.tracks || []).length) { delete x.previews; delete x.durations; delete x.trackDetails; }   // can't line previews up any more
        x.tracks = titles;
      }
      for (const [k, v] of Object.entries(o.links || {})) { if (v) x.links[k] = clean(v); else delete x.links[k]; }
      if (Array.isArray(o.videos)) x.videos = o.videos;
      if (o.lyrics) x.lyrics = o.lyrics;
      if (Array.isArray(o.customLinks)) x.customLinks = o.customLinks.filter((l) => l?.name && /^https?:\/\//.test(l.url || ''));
    }
    x.cover = coverPath(x.cover);
    if (x.videos) x.videos = x.videos.map((v) => ({ id: youtubeId(v.id || v.url), title: clean(v.title || '') })).filter((v) => v.id);   // music videos (YouTube), shown in the More by section
    out.push(x);
  }
  out.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (a.title || '').localeCompare(b.title || ''));
  // your arrangement: listed releases keep your order; anything not listed (a brand-new release) goes first, newest first
  if (Array.isArray(ov.order) && ov.order.length) {
    const pos = new Map(ov.order.map((k, i) => [k, i]));
    const rank = (r) => (pos.has(releaseKey(r)) ? pos.get(releaseKey(r)) : pos.has('id:' + r.id) ? pos.get('id:' + r.id) : -1);
    return out.map((r, i) => ({ r, i })).sort((a, b) => { const x = rank(a.r), y = rank(b.r); return x === y ? a.i - b.i : x - y; }).map((e) => e.r);
  }
  return out;
}

// Site-wide settings laid over config.json
export function applySite(config, ov) {
  const s = ov.site || {};
  const c = { ...config };
  for (const k of ['siteTitle', 'siteUrl', 'footerName', 'instagramUrl', 'contactEmail']) if (typeof s[k] === 'string' && s[k].trim()) c[k] = s[k].trim();
  c.slots = Math.min(16, Math.max(6, Math.round(Number(s.slots) || 10)));
  c.spin = Math.min(0.2, Math.max(0, Number.isFinite(Number(s.spin)) && s.spin !== '' && s.spin != null ? Number(s.spin) : 0.025));
  c.instagram = s.instagram || {};
  for (const k of ['description', 'shareImage', 'favicon']) if (typeof s[k] === 'string' && s[k].trim()) c[k] = s[k].trim();
  c.gridCols = [3, 4, 5, 6].includes(Number(s.gridCols)) ? Number(s.gridCols) : 0;
  c.coverScale = Math.min(1.3, Math.max(0.7, Number(s.coverScale) || 1));
  c.showFooter = s.showFooter !== false;
  c.stopWatching = (ov.stopWatching || []).map(String);
  const stopped = new Set((ov.stopWatching || []).map((n) => String(n).toLowerCase()));
  c.artists = (config.artists || []).filter((a) => !stopped.has(a.name.toLowerCase()));
  for (const n of ov.artists || []) if (n && !stopped.has(String(n).toLowerCase()) && !c.artists.some((a) => a.name.toLowerCase() === String(n).toLowerCase())) c.artists.push({ name: String(n) });
  return c;
}
