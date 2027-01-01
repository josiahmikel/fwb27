#!/usr/bin/env node
// Finds every release on the label in public store catalogs and rebuilds the site.
// Sources: Deezer (label field per album, no key), MusicBrainz (label releases + Bandcamp links),
// Apple/iTunes (link by UPC), Spotify (optional: SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET env vars).
// Usage: node scripts/update.mjs [--offline]   (--offline only rebuilds the HTML from saved data)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, DEFAULT_INSTAGRAM } from './render.mjs';
import { lookup as odesliLookup } from './odesli.mjs';
import { buildAdmin } from './admin.mjs';
import { loadOverrides, applyOverrides, applySite } from './overrides.mjs';
import { fromCatalog, lyricsFor } from './lyrics.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'site', 'data', 'releases.json');
const CACHE = path.join(ROOT, 'data', 'cache.json');
const UA = 'label-discography-site/1.0 (+https://github.com)';
const offline = process.argv.includes('--offline');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch {}

const baseConfig = JSON.parse(await fs.readFile(path.join(ROOT, 'config.json'), 'utf8'));
const overrides = await loadOverrides(ROOT);   // hand edits from the admin page (data/overrides.json)
const config = applySite(baseConfig, overrides);
const stopped = new Set((overrides.stopWatching || []).map((n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, '')));   // artists we no longer look for new releases from
const unhidden = new Set((overrides.unhide || []).map((h) => String(h).replace(/^0+/, '')));
const configHide = (baseConfig.hide || []).filter((h) => !unhidden.has(String(h).replace(/^0+/, '')));
const squash = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const match = (s) => squash(s).includes(squash(config.labelMatch)); // "Friends With Bears", "friendswithbears", "forevermore / Friends With Bears Records"
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}
async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data, null, 2) + '\n');
}

async function getJson(url, opts = {}, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (res.status === 429 || res.status >= 500) { await sleep(2000 * (i + 1)); continue; }
      if (!res.ok) return null;
      const json = await res.json();
      if (json?.error?.code === 4) { await sleep(5000); continue; } // Deezer quota
      return json;
    } catch { await sleep(1000 * (i + 1)); }
  }
  return null;
}

const existing = await readJson(DATA, { releases: [] });
const cache = await readJson(CACHE, { notLabel: {}, apple: {}, spotify: {}, artistIds: {} });
const releases = new Map(existing.releases.map((r) => [r.id, r]));
const normalizeArtistCase = (name) => {
  if (typeof name !== 'string') return name;
  const normalized = name.trim().toLowerCase();
  if (normalized === 'zaiyo') return 'zaiyo';
  if (normalized === 'stargirl ✰ mare') return 'Stargirl Mare';
  return name;
};
for (const release of releases.values()) {
  release.artist = normalizeArtistCase(release.artist);
  if (Array.isArray(release.artists)) release.artists = release.artists.map(normalizeArtistCase);
  if (release.links) {
    for (const service of ['boomplay', 'lineMusic', 'lissen', 'coda', 'claro', 'localRecordStore', 'youtube']) delete release.links[service];
  }
}
const now = new Date().toISOString();
const found = new Set();

// ---------- Deezer ----------
const deezer = (p) => getJson('https://api.deezer.com' + p).finally(() => sleep(150));

async function deezerArtistId(name) {
  if (cache.artistIds[name]) return cache.artistIds[name];
  const r = await deezer('/search/artist?q=' + encodeURIComponent(name));
  const hit = r?.data?.find((a) => norm(a.name) === norm(name));
  if (hit) cache.artistIds[name] = hit.id;
  return hit?.id;
}

async function scanArtist(artist, roster) {
  const id = artist.deezerId || (await deezerArtistId(artist.name));
  if (!id) { console.log(`  ? no Deezer artist for "${artist.name}"`); return; }
  let url = `/artist/${id}/albums?limit=100`;
  const albums = [];
  while (url) {
    const page = await deezer(url);
    if (!page?.data) break;
    albums.push(...page.data);
    url = page.next ? page.next.replace('https://api.deezer.com', '') : null;
  }
  for (const a of albums) {
    const key = 'dz' + a.id;
    if (cache.notLabel[key]) continue;
    if (releases.has(key) && releases.get(key).source !== 'manual') { found.add(key); continue; }
    const full = await deezer('/album/' + a.id);
    if (!full || full.error) continue;
    if (!match(full.label)) { cache.notLabel[key] = full.label || ''; continue; }
    found.add(key);
    const prev = releases.get(key) || {};
    releases.set(key, {
      ...prev,
      id: key,
      title: full.title,
      artist: full.artist?.name || artist.name,
      artists: (full.contributors || []).map((c) => c.name),
      type: full.record_type || 'album',
      date: full.release_date,
      upc: full.upc,
      label: full.label,
      cover: full.cover_xl || full.cover_big,
      tracks: (full.tracks?.data || []).map((t) => t.title),
      links: { ...(prev.links || {}), deezer: full.link },
      firstSeen: prev.firstSeen || now,
      source: 'deezer',
    });
    console.log(`  + ${full.artist?.name} — ${full.title} (${full.release_date})`);
    if (config.discoverFeaturedArtists) {
      for (const c of full.contributors || []) roster.add(c.name, c.id);
      for (const t of full.tracks?.data || []) roster.add(t.artist?.name, t.artist?.id);
    }
  }
}

// ---------- MusicBrainz ----------
async function musicbrainz(roster) {
  if (!config.musicbrainzLabelId) return [];
  const r = await getJson(`https://musicbrainz.org/ws/2/release?label=${config.musicbrainzLabelId}&fmt=json&limit=100&inc=artist-credits+url-rels`);
  const out = [];
  for (const rel of r?.releases || []) {
    for (const ac of rel['artist-credit'] || []) roster.add(ac.name);
    out.push({
      title: rel.title,
      artist: (rel['artist-credit'] || []).map((a) => a.name + (a.joinphrase || '')).join(''),
      links: Object.fromEntries((rel.relations || []).map((x) => x.url.resource)
        .map((u) => [u.includes('bandcamp.com') ? 'bandcamp' : u.includes('ninaprotocol') ? 'nina' : u.includes('soundcloud') ? 'soundcloud' : null, u])
        .filter(([k]) => k)),
    });
  }
  return out;
}

// ---------- Spotify (optional) ----------
async function spotifyToken() {
  const { SPOTIFY_CLIENT_ID: id, SPOTIFY_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret) return null;
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  return res.ok ? (await res.json()).access_token : null;
}
async function spotify(token, p) {
  return token ? getJson('https://api.spotify.com/v1' + p, { headers: { Authorization: 'Bearer ' + token } }) : null;
}

// Label-wide: every Spotify album whose label field matches. Merges with Deezer entries by UPC.
async function spotifyLabelImport(token, roster) {
  const names = config.labelSearchNames || [config.labelName];
  const ids = new Set();
  for (const name of names) {
    for (let offset = 0; offset < 1000; ) {
      let page = await spotify(token, `/search?type=album&limit=50&offset=${offset}&q=${encodeURIComponent(`label:"${name}"`)}`);
      let size = 50;
      if (!page) { size = 10; page = await spotify(token, `/search?type=album&limit=10&offset=${offset}&q=${encodeURIComponent(`label:"${name}"`)}`); }
      const items = page?.albums?.items || [];
      items.forEach((a) => a && ids.add(a.id));
      if (items.length < size) break;
      offset += size;
    }
  }
  console.log(`Spotify label search: ${ids.size} candidate albums`);
  const list = [...ids];
  for (let i = 0; i < list.length; i += 20) {
    const res = await spotify(token, '/albums?ids=' + list.slice(i, i + 20).join(','));
    for (const al of res?.albums || []) {
      if (!al || (al.label && !match(al.label))) continue;
      const upc = al.external_ids?.upc;
      const same = upc && [...releases.values()].find((r) => r.upc && r.upc.replace(/^0+/, '') === upc.replace(/^0+/, ''));
      const key = same?.id || 'sp' + al.id;
      const prev = releases.get(key) || {};
      if (!releases.has(key)) console.log(`  + ${al.artists[0]?.name} — ${al.name} (${al.release_date})`);
      found.add(key);
      releases.set(key, {
        id: key,
        title: al.name,
        artist: al.artists.map((a) => a.name).join(', '),
        artists: al.artists.map((a) => a.name),
        type: al.album_type,
        date: al.release_date,
        upc: upc || prev.upc,
        label: al.label,
        ...prev,
        cover: prev.cover || al.images?.[0]?.url,
        links: { ...(prev.links || {}), spotify: al.external_urls?.spotify },
        firstSeen: prev.firstSeen || now,
        source: prev.source || 'spotify',
      });
      for (const a of al.artists) roster.add(a.name);
    }
  }
}

// UPCs from config.upcs and from any file dropped in catalog/ (CSV, TXT, a the distributor export, a royalty report...).
async function upcImport(roster) {
  const upcs = new Set((config.upcs || []).map(String));
  try {
    for (const f of await fs.readdir(path.join(ROOT, 'catalog'))) {
      const text = await fs.readFile(path.join(ROOT, 'catalog', f), 'utf8').catch(() => '');
      for (const m of text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n').matchAll(/(?<![\d.])\d{12,13}(?![\d.])/g)) upcs.add(m[0]);
    }
  } catch {}
  // UPCs of releases delivered to the distributor but not live yet (written by scripts/admin.mjs; numbers only, no titles). The hourly run uses these to notice the moment a store has the release.
  try { for (const m of (await fs.readFile(path.join(ROOT, 'data', 'pending-upcs.txt'), 'utf8')).matchAll(/\d{12,13}/g)) upcs.add(m[0]); } catch {}
  if (!upcs.size) return;
  console.log(`UPC lookup: ${upcs.size} codes`);
  const known = new Set([...releases.values()].map((r) => (r.upc || '').replace(/^0+/, '')));
  for (const raw of upcs) {
    const bare = raw.replace(/^0+/, '');
    if (known.has(bare)) continue;
    let a = null;
    for (const v of [...new Set([bare.padStart(12, '0'), bare.padStart(13, '0'), raw])]) {
      a = await deezer('/album/upc:' + v);
      if (a && !a.error) break;
      a = null;
    }
    if (!a) {
      // Not on Deezer yet: try Apple Music, which often lists new releases first.
      const it = (await getJson(`https://itunes.apple.com/lookup?upc=${bare}&entity=album`))?.results?.[0];
      if (!it) { console.log(`  ? UPC ${raw} not in stores yet`); continue; }
      if (Date.parse(it.releaseDate) > Date.now()) { console.log(`  ? UPC ${raw} is only a pre-order on Apple (${it.releaseDate}), not public yet`); continue; }
      const key = 'am' + it.collectionId;
      known.add(bare); found.add(key);
      if (!releases.has(key)) {
        releases.set(key, {
          id: key, title: it.collectionName.replace(/ - (EP|Single)$/, ''), artist: it.artistName, artists: [it.artistName],
          type: /- Single$/.test(it.collectionName) ? 'single' : /- EP$/.test(it.collectionName) ? 'ep' : 'album',
          date: it.releaseDate?.slice(0, 10), upc: raw, cover: it.artworkUrl100?.replace('100x100bb', '1000x1000bb'),
          links: { apple: it.collectionViewUrl?.replace(/[?&]uo=4/, '') }, firstSeen: now, source: 'apple',
        });
        console.log(`  + (upc, Apple) ${it.artistName} — ${it.collectionName}`);
      }
      continue;
    }
    const key = 'dz' + a.id;
    known.add(bare);
    found.add(key);
    if (releases.has(key)) continue;
    releases.set(key, {
      id: key, title: a.title, artist: a.artist?.name, artists: (a.contributors || []).map((c) => c.name),
      type: a.record_type, date: a.release_date, upc: a.upc, label: a.label, cover: a.cover_xl,
      tracks: (a.tracks?.data || []).map((t) => t.title),
      links: { deezer: a.link }, firstSeen: now, source: 'upc',
    });
    roster.add(a.artist?.name, a.artist?.id);
    console.log(`  + (upc) ${a.artist?.name} — ${a.title}`);
  }
}


// the auto-made smart-link pages for each release, listed one per line in catalog/smart-links.txt. Each page lists every store the release is on.
// We only read the page itself (title, artist, store names). We never follow the store buttons: they are click trackers and would count as fake fan clicks.
async function smartLinkImport() {
  let text = '';
  try { text = await fs.readFile(path.join(ROOT, 'catalog', 'smart-links.txt'), 'utf8'); } catch { return; }
  const urls = [...new Set(text.split('\n').map((l) => l.trim()).filter((l) => /^https?:\/\//.test(l)))];
  if (!urls.length) return;
  console.log(`Smart links: ${urls.length} page(s)`);
  cache.smart ||= {};
  for (const url of urls) {
    let page = cache.smart[url];
    if (!page || Date.now() - page.at > 7 * 864e5) {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': UA } });
        const h = res.ok ? await res.text() : '';
        if (h) {
          const title = (h.match(/property="og:title" content="([^"]*)"/) || h.match(/<title[^>]*>([^<]*)/) || [])[1] || '';
          const arts = (h.match(/artists:\[([^\]]*)\]/) || [])[1] || '';
          page = {
            at: Date.now(),
            title: title.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"'),
            artists: [...arts.matchAll(/"([^"]+)"/g)].map((m) => m[1]),
            platforms: [...new Set([...h.matchAll(/<a service="([a-z0-9_-]+)"/g)].map((m) => m[1]).filter((service) => !['boomplay', 'linemusic', 'lissen', 'coda', 'claro', 'localrecordstore'].includes(service)))],
          };
          cache.smart[url] = page;
        }
      } catch {}
      await sleep(800);
    }
    if (!page) { console.log(`  ? could not read ${url}`); continue; }
    const hits = [...releases.values()].filter((r) => norm(r.title) === norm(page.title) && (!page.artists.length || page.artists.some((a) => norm(r.artist).includes(norm(a)) || norm(a).includes(norm(r.artist)))));
    if (!hits.length) { console.log(`  ? no release matches "${page.title}" (${page.artists.join(', ')}) at ${url}`); continue; }
    for (const r of hits) { r.smartLink = url; r.platforms = page.platforms; }
    console.log(`  + ${url} -> ${hits.map((r) => r.title).join(', ')} (${page.platforms.length} stores)`);
  }
}

// config.links: paste any Spotify / Apple Music / Deezer album URL and it is added (no keys needed).
async function manualLinks() {
  for (const url of config.links || []) {
    const key = 'url:' + url;
    if (releases.has(key)) { found.add(key); continue; }
    let r = null;
    if (url.includes('deezer.com')) {
      const id = url.match(/album\/(\d+)/)?.[1];
      const a = id && (await deezer('/album/' + id));
      if (a && !a.error) r = { title: a.title, artist: a.artist?.name, type: a.record_type, date: a.release_date, upc: a.upc, cover: a.cover_xl, links: { deezer: a.link } };
    } else if (url.includes('music.apple.com')) {
      const id = url.match(/\/(\d+)(\?|$)/)?.[1];
      const a = id && (await getJson(`https://itunes.apple.com/lookup?id=${id}&entity=album`))?.results?.[0];
      if (a) r = { title: a.collectionName.replace(/ - (EP|Single)$/, ''), artist: a.artistName, type: a.collectionType, date: a.releaseDate?.slice(0, 10), cover: a.artworkUrl100?.replace('100x100bb', '1000x1000bb'), links: { apple: url } };
    } else if (url.includes('spotify.com')) {
      const o = await getJson('https://open.spotify.com/oembed?url=' + encodeURIComponent(url));
      if (o) r = { title: o.title, artist: '', type: 'album', date: '', cover: o.thumbnail_url, links: { spotify: url } };
    }
    if (!r) { console.log(`  ? could not read ${url}`); continue; }
    const dup = r.upc && [...releases.values()].find((x) => x.upc === r.upc);
    if (dup) { dup.links = { ...r.links, ...dup.links }; continue; }
    releases.set(key, { id: key, ...r, firstSeen: now, source: 'link' });
    found.add(key);
    console.log(`  + (link) ${r.artist} — ${r.title}`);
  }
}

// ---------- run ----------
if (!offline) {
  const roster = {
    list: [], seen: new Set(),
    add(name, deezerId) {
      const k = deezerId ? 'id' + deezerId : norm(name);
      if (!name || stopped.has(norm(name)) || this.seen.has(k) || (!deezerId && this.seen.has('name' + norm(name)))) return;
      this.seen.add(k); this.seen.add('name' + norm(name));
      this.list.push({ name, deezerId });
    },
  };
  for (const a of config.artists) roster.add(a.name, a.deezerId);
  for (const r of releases.values()) for (const n of [r.artist, ...(r.artists || [])]) roster.add(n);

  console.log('MusicBrainz…');
  const mb = await musicbrainz(roster);

  const token = await spotifyToken();
  if (token) await spotifyLabelImport(token, roster);
  else console.log('No Spotify keys: skipping label-wide search (set SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET).');

  await manualLinks();
  await upcImport(roster);

  console.log('Deezer catalog scan…');
  for (let i = 0; i < roster.list.length; i++) {
    console.log(`- ${roster.list[i].name}`);
    await scanArtist(roster.list[i], roster);
  }

  console.log('Track lists…');
  for (const r of releases.values()) {
    if (r.tracks?.length) continue;
    if (r.id.startsWith('dz')) {
      const a = await deezer('/album/' + r.id.slice(2));
      if (a && !a.error) { r.tracks = (a.tracks?.data || []).map((t) => t.title); console.log(`  + tracks for ${r.title} (${r.tracks.length})`); }
    } else if (r.id.startsWith('am')) {
      const it = await getJson(`https://itunes.apple.com/lookup?id=${r.id.slice(2)}&entity=song`);
      const t = (it?.results || []).filter((x) => x.wrapperType === 'track').sort((x, y) => x.trackNumber - y.trackNumber).map((x) => x.trackName);
      if (t.length) { r.tracks = t; console.log(`  + tracks for ${r.title} (${t.length}, Apple)`); }
      await sleep(300);
    }
  }

  console.log('Song previews…');
  // Apple Music hosts a free 30 second preview for every track. We only save the links (nothing is downloaded or uploaded).
  cache.previews ||= {};
  for (const r of releases.values()) {
    const bare = (r.upc || '').replace(/^0+/, '');
    if (!bare) continue;
    if (!cache.previews[bare] || cache.previews[bare].some((x) => x.ms === undefined)) {   // (entries saved before durations existed are fetched once more)
      let it = await getJson(`https://itunes.apple.com/lookup?upc=${r.upc}&entity=song`);
      if (!it?.results?.length) it = await getJson(`https://itunes.apple.com/lookup?upc=${bare}&entity=song`);   // some barcodes only match without the leading zero
      const tr = (it?.results || []).filter((x) => x.wrapperType === 'track' && x.previewUrl).sort((a, b) => (a.discNumber || 1) - (b.discNumber || 1) || a.trackNumber - b.trackNumber);
      if (tr.length) cache.previews[bare] = tr.map((x) => ({ name: x.trackName, url: x.previewUrl, ms: x.trackTimeMillis || 0 }));
      await sleep(1500);
    }
    const pv = cache.previews[bare];
    if (!pv) continue;
    // line the previews up with our track list; if the two lists disagree, trust Apple's names
    if ((r.tracks || []).length !== pv.length) r.tracks = pv.map((x) => x.name);
    r.previews = pv.map((x) => x.url);
    r.durations = pv.map((x) => x.ms || 0);
  }

  await smartLinkImport();

  console.log('Other stores (Odesli)…');
  if (!process.env.ODESLI_API_KEY) console.log('  no ODESLI_API_KEY set: only Deezer / Apple / Bandcamp links for now.');
  else {
    cache.odesli ||= {};
    for (const r of releases.values()) {
      const from = r.links.apple || r.links.deezer || r.links.spotify;
      if (!from) continue;
      const c = cache.odesli[r.id];
      // Looked up once, when the release first shows up. Only if that first answer came back thin (a brand-new release whose stores
      // are not all live yet) is it tried again on later runs, for up to two weeks. Everything else is never asked about again.
      const thin = c && Object.keys(c.links).length < 4 && Date.now() - c.at < 14 * 864e5;
      if (c && !thin) { r.links = { ...c.links, ...r.links }; if (c.page) r.page = c.page; continue; }
      const res = await odesliLookup(from, process.env.ODESLI_API_KEY, getJson);
      if (!res) { console.log(`  ? no answer for ${r.title}`); await sleep(1500); continue; }
      cache.odesli[r.id] = { at: Date.now(), links: res.links, page: res.page };
      r.links = { ...res.links, ...r.links };                 // our own direct links (Apple, Deezer, Bandcamp) win
      if (res.page) r.page = res.page;
      console.log(`  + ${r.title}: ${Object.keys(res.links).join(', ')}`);
      await sleep(1500);
    }
  }

  console.log('Store links…');
  for (const r of releases.values()) {
    if (r.upc && !r.links.apple) {
      if (!(r.upc in cache.apple)) {
        const it = await getJson(`https://itunes.apple.com/lookup?upc=${r.upc}&entity=album`);
        cache.apple[r.upc] = it?.results?.[0]?.collectionViewUrl?.replace('?uo=4', '') || null;
        await sleep(300);
      }
      if (cache.apple[r.upc]) r.links.apple = cache.apple[r.upc];
    }
    if (token && r.upc && !r.links.spotify) {
      const s = await spotify(token, `/search?type=album&limit=1&q=upc:${r.upc}`);
      const u = s?.albums?.items?.[0]?.external_urls?.spotify;
      if (u) r.links.spotify = u;
    }
    const m = mb.find((x) => norm(x.title) === norm(r.title) && norm(x.artist).includes(norm(r.artist)));
    if (m) r.links = { ...m.links, ...r.links };
  }

  // Releases that vanished from the catalog stay listed (takedowns are rare; edit config.hide to remove).
  await writeJson(CACHE, cache);
}

const cleanVersion = (v) => { const s = v ? String(v).trim() : ''; return s && s.toLowerCase() !== 'original' ? s : ''; };

async function mergeCatalog(roster) {
  const tl = await readJson(path.join(ROOT, 'data', 'catalog-import.json'), null);
  if (!tl?.releases?.length) return;
  const byUpc = new Map();
  for (const r of releases.values()) {
    const u = (r.upc || '').replace(/^0+/, '');
    if (u) byUpc.set(u, r);
  }
  let count = 0;
  for (const raw of tl.releases) {
    if (raw.status !== 'live') continue;
    const who = (raw.participants || []).map((p) => p?.name).filter(Boolean);
    const known = raw.upc && byUpc.get((raw.upc || '').replace(/^0+/, ''));
    if (!known && who.length && who.every((n) => stopped.has(norm(n)))) continue;   // an artist we stopped following: do not pick up their new releases
    count++;
    const bare = (raw.upc || '').replace(/^0+/, '');
    const existing = bare ? byUpc.get(bare) : null;
    const baseTitle = raw.title || 'Untitled';
    const extra = cleanVersion(raw.version) || cleanVersion(raw.remixTitle);
    const title = extra ? `${baseTitle} (${extra})` : baseTitle;
    const participants = (raw.participants || []).map((p) => p?.name).filter(Boolean);
    const artist = participants.join(', ');
    const date = raw.originalReleaseDate || raw.releaseDate || '';
    const genre = [raw.primaryGenre, raw.secondaryGenre].filter(Boolean).join(' / ');
    const cLine = raw.cLine ? [raw.cYear, raw.cLine].filter(Boolean).join(' ') : '';
    const tracks = (raw.tracks || []).map((t) => {
      const v = cleanVersion(t.version);
      return {
        title: (v ? `${t.title} (${v})` : t.title) || 'Untitled',
        explicit: Boolean(t.lyrics?.explicit),
        writers: (t.writers || []).map((w) => ({ name: w.name, role: w.role || [] })),
        credits: (t.credits || []).map((c) => ({ name: c.name, role: c.role || [] })),
      };
    });
    if (roster) for (const n of participants) roster.add(n);

    const key = existing?.id || `tl${raw.id}`;
    const prev = existing || releases.get(key) || {};
    releases.set(key, {
      ...prev,
      id: key,
      title,
      artist: artist || prev.artist,
      artists: participants.length ? participants : prev.artists,
      type: (raw.type || prev.type || 'album').toLowerCase(),
      date: date || prev.date,
      upc: raw.upc || prev.upc,
      label: raw.label || prev.label,
      genre: genre || prev.genre,
      cLine: cLine || prev.cLine,
      tracks: tracks.length ? tracks.map((t) => t.title) : prev.tracks,
      trackDetails: tracks.length ? tracks : prev.trackDetails,
      links: prev.links || {},
      firstSeen: prev.firstSeen || now,
      source: 'catalog',
      storeLive: Boolean(prev.storeLive || (existing && existing.source !== 'catalog')),   // a store (Deezer, Apple...) already has it
    });
  }
  console.log(`the distributor: ${count} live release(s) merged as primary source.`);
}

await mergeCatalog(null);

for (const extra of config.extraReleases || []) releases.set(extra.id, { source: 'manual', links: {}, ...extra });
const byUpc = new Map();
for (const r of [...releases.values()].sort((a, b) => (a.id.startsWith('dz') ? -1 : 1) - (b.id.startsWith('dz') ? -1 : 1))) {
  const u = (r.upc || '').replace(/^0+/, '');
  if (!u) continue;
  if (byUpc.has(u)) { const keep = byUpc.get(u); keep.links = { ...r.links, ...keep.links }; releases.delete(r.id); }
  else byUpc.set(u, r);
}
const hiddenByConfig = [...releases.values()].filter((r) => [r.id, r.title, (r.upc || '').replace(/^0+/, '')].some((v) => v && (baseConfig.hide || []).map((h) => String(h).replace(/^0+/, '')).includes(v)));
const list = [...releases.values()]
  .map((r) => ({ ...r, artist: normalizeArtistCase(r.artist), artists: Array.isArray(r.artists) ? r.artists.map(normalizeArtistCase) : r.artists }))
  // Delivered to the distributor but not out yet: admin page only. It goes public as soon as a store really has it (Deezer, or Apple once past its pre-order),
  // which is often the evening before; the release date (Pacific time) is only the fallback.
  .filter((r) => !(r.source === 'catalog' && !r.storeLive && r.date > new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })))
  .filter((r) => ![r.id, r.title, (r.upc || '').replace(/^0+/, '')].some((v) => v && configHide.map((h) => String(h).replace(/^0+/, '')).includes(v)))
  .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title));

const before = new Set(existing.releases.map((r) => r.id));
const added = list.filter((r) => !before.has(r.id));
const changed = JSON.stringify(list) !== JSON.stringify(existing.releases);
await writeJson(DATA, { label: config.labelName, updated: changed ? now : existing.updated || now, releases: list });
// Hand edits are laid over the automatic list only for display: site/data/releases.json stays the plain automatic result,
// so removing an edit puts the automatic value back. The admin page reads both.
const basePath = (() => { try { return new URL(config.siteUrl).pathname.replace(/\/+$/, ''); } catch { return ''; } })();
const effective = applyOverrides(list, overrides, basePath);
// Lyrics: refresh from the Too Lost import when this machine has one; otherwise keep what was saved before.
const today = now.slice(0, 10);
const catalog = await readJson(path.join(ROOT, 'data', 'catalog-import.json'), null);
const savedLyrics = await readJson(path.join(ROOT, 'data', 'lyrics.json'), {});
const imported = catalog?.releases ? { ...savedLyrics, ...fromCatalog(list, catalog.releases, today) } : savedLyrics;
await writeJson(path.join(ROOT, 'data', 'lyrics.json'), imported);
await writeJson(path.join(ROOT, 'site', 'data', 'lyrics.json'), imported);
await render(ROOT, config, effective.map((r) => ({ ...r, trackLyrics: lyricsFor(r, imported, today) })));
await writeJson(path.join(ROOT, 'site', 'data', 'overrides.json'), overrides);
await writeJson(path.join(ROOT, 'site', 'data', 'site.json'), {
  siteTitle: config.siteTitle, siteUrl: config.siteUrl, footerName: config.footerName || 'Friends With Bears Records',
  instagramUrl: config.instagramUrl || 'https://www.instagram.com/friendswbears/', contactEmail: config.contactEmail || 'hi@friendswithbears.com',
  slots: config.slots, spin: config.spin, instagram: { ...DEFAULT_INSTAGRAM, ...(config.instagram || {}) }, artists: config.artists.map((a) => a.name), hide: baseConfig.hide.length,
  stopWatching: overrides.stopWatching || [], description: config.description || '', shareImage: config.shareImage || '', favicon: config.favicon || '', gridCols: config.gridCols, coverScale: config.coverScale, showFooter: config.showFooter,
  configHidden: hiddenByConfig.map((r) => ({ entry: (r.upc || r.id), title: r.title, artist: r.artist, cover: r.cover || '' })).filter((x) => unhidden.size === 0 || !unhidden.has(String(x.entry).replace(/^0+/, ''))),
});
await buildAdmin(ROOT);
console.log(`\n${list.length} releases on the site, ${added.length} new.`);
for (const r of added) console.log(`NEW: ${r.artist} — ${r.title}`);
