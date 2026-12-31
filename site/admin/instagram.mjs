// The admin page's Instagram tab, and the GitHub reading/writing it needs.
import { queueRows, allPosts } from './ig-rows.mjs';
import { cropPlan, SHAPES } from './ig-crop.mjs';
import { driveId, driveLink, drivePlayer, driveStill, instagramPlayer, mentions, collaborators } from './ig-video.mjs';
import { drawAlbum, ALBUM_STYLE } from './ig-album.mjs';
import { monthGrid, shiftMonth, entries, moveEntry } from './ig-calendar.mjs';
import { DEFAULTS, laDate, isPast, buildCaption, artistNames } from './ig-rules.mjs';

import { lock, unlock, lockBytes, unlockBytes } from './ig-crypto.mjs';

export { isPast };
const PLANNER = 'data/planner.enc.json';
const FILE = 'data/overrides.json';

const url = (conn, path) => `https://api.github.com/repos/${conn.repo}/contents/${path}`;
const headers = (conn) => ({ Authorization: 'Bearer ' + conn.token, Accept: 'application/vnd.github+json' });

async function readRepo(conn, path, fallback, fetch = globalThis.fetch) {
  const r = await fetch(`${url(conn, path)}?ref=${encodeURIComponent(conn.branch || 'main')}&_=${Date.now()}`, { headers: headers(conn), cache: 'no-store' });
  if (r.status === 404) return { json: fallback };
  if (!r.ok) throw new Error('GitHub said ' + r.status);
  const { content, sha } = await r.json();
  const bytes = Uint8Array.from(atob(content.replace(/\s/g, '')), (c) => c.charCodeAt(0));
  return { json: JSON.parse(new TextDecoder().decode(bytes)), sha };
}
export const readRepoJson = async (conn, path, fallback, fetch) => (await readRepo(conn, path, fallback, fetch)).json;

// Writes only over the version that was read: if someone saved in between, read again and re-apply the change.
async function editOverrides({ conn, fetch = globalThis.fetch }, message, change) {
  for (let attempt = 0; ; attempt++) {
    const { json, sha } = await readRepo(conn, FILE, {}, fetch);
    const next = change(json);
    const bytes = new TextEncoder().encode(JSON.stringify(next, null, 2) + '\n');
    const r = await fetch(url(conn, FILE), { method: 'PUT', headers: headers(conn), body: JSON.stringify({ message, sha, branch: conn.branch || 'main', content: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) }) });
    if (r.ok) return next;
    if ((r.status !== 409 && r.status !== 422) || attempt >= 4) throw new Error('GitHub said ' + r.status);
    await new Promise((done) => setTimeout(done, 300 * (attempt + 1)));
  }
}

const jsonContent = (value) => { const bytes = new TextEncoder().encode(JSON.stringify(value)); return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')); };
const openPlanner = async (file, password) => {
  if (!file) return { posts: {}, replaced: {} };
  try { return { posts: {}, replaced: {}, ...(await unlock(file, password)) }; }
  catch { throw new Error('Your planned posts were locked with a different admin password, so nothing was changed.'); }
};
export const readPlanner = async ({ conn, password, fetch }) => openPlanner(await readRepoJson(conn, PLANNER, null, fetch), password);

// the owner's posts: locked before they leave the browser, and only written over the version that was read
export async function savePlanner(mutate, { conn, password, fetch = globalThis.fetch }) {
  for (let attempt = 0; ; attempt++) {
    const { json, sha } = await readRepo(conn, PLANNER, null, fetch);
    const planner = await openPlanner(json, password);
    mutate(planner);
    const file = { ...(await lock(planner, password)), replacedKeys: Object.keys(planner.replaced) };
    const r = await fetch(url(conn, PLANNER), { method: 'PUT', headers: headers(conn), body: JSON.stringify({ message: 'Admin: planner', sha, branch: conn.branch || 'main', content: jsonContent(file) }) });
    if (r.ok) return planner;
    if ((r.status !== 409 && r.status !== 422) || attempt >= 4) throw new Error('GitHub said ' + r.status);
    await new Promise((done) => setTimeout(done, 300 * (attempt + 1)));
  }
}
export async function savePicture(bytes, { conn, password, fetch = globalThis.fetch }) {
  const path = 'data/planner/' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('') + '.json';
  const r = await fetch(url(conn, path), { method: 'PUT', headers: headers(conn), body: JSON.stringify({ message: 'Admin: planner picture', branch: conn.branch || 'main', content: jsonContent(await lockBytes(bytes, password)) }) });
  if (!r.ok) throw new Error('GitHub said ' + r.status);
  return path;
}
export const readPicture = async (path, { conn, password, fetch }) => unlockBytes(await readRepoJson(conn, path, null, fetch), password);

// a release edit: the site's copy can be a minute or two old, so never write old queue settings back over newer ones
export const saveOverrides = (next, message, deps) => editOverrides(deps, message, (current) => (current.autopost ? { ...next, autopost: current.autopost } : next));

export async function saveAutopost(mutate, deps) {
  // the commit message is public: no titles
  const saved = await editOverrides(deps, 'Admin: Instagram queue', (current) => {
    const autopost = { ...current.autopost, releases: { ...(current.autopost?.releases || {}) } };
    mutate(autopost);
    return { ...current, autopost };
  });
  return saved.autopost;
}

// artist usernames are the same ones the Artists panel edits; an empty one switches a built-in username off
export async function saveHandles(handles, deps) {
  const saved = await editOverrides(deps, 'Admin: Instagram username', (current) => ({ ...current, site: { ...current.site, instagram: { ...current.site?.instagram, ...handles } } }));
  return saved.site;
}

const STYLE = `<style>
  .ig .warn { margin-bottom: 10px; color: var(--warn); }
  .ig .month-nav { display: inline-flex; align-items: center; gap: 8px; margin-left: 8px; }
  .ig .month-nav b { min-width: 130px; text-align: center; font-weight: 550; }
  .ig h4 { margin: 20px 0 8px; font-size: 14px; font-weight: 600; }
  .ig .board { display: grid; grid-template-columns: minmax(0, 1fr) 264px; gap: 24px; align-items: start; }
  .ig .upnext { display: grid; gap: 6px; }
  .ig .upnext h4 { margin: 0 0 4px; }
  .ig .soon-post { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 6px 8px 6px 6px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); text-align: left; cursor: pointer; }
  .ig .soon-post:hover { background: var(--raise); }
  .ig .soon-post img, .ig .soon-post .nopic { width: 40px; height: 40px; border-radius: 4px; object-fit: cover; background: #3a3a3f; }
  .ig .soon-post span { display: grid; min-width: 0; }
  .ig .soon-post b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 550; font-size: 13px; }
  .ig .soon-post small { color: var(--ink2); font-size: 12px; font-variant-numeric: tabular-nums; }
  body.inspecting .ig .board { grid-template-columns: minmax(0, 1fr); }
  body.inspecting .ig .upnext { display: none; }
  @media (max-width: 1200px) { .ig .board { grid-template-columns: minmax(0, 1fr); } }
  .ig .settings { display: flex; flex-wrap: wrap; gap: 14px; align-items: flex-end; padding: 16px; margin-bottom: 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
  .ig .settings[hidden] { display: none; }
  .ig .said { margin: 12px 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .ig .gone { display: grid; gap: 6px; } .ig .gone p { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .ig .settings label { display: grid; gap: 4px; font-size: 12px; color: var(--ink2); }
  .ig .settings .wide { flex: 1; min-width: 220px; }
  .ig textarea.field { width: 100%; }
  .ig .settings .switch { display: inline-flex; height: 38px; align-items: center; color: var(--ink); font-size: 14px; }
  .ig .week, .ig .month { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
  .ig .month { gap: 1px; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; background: var(--line); }
  .ig .week span { font-size: 12px; color: var(--ink2); padding: 0 8px 6px; }
  .ig .day { min-height: clamp(104px, 10vw, 156px); padding: 6px; background: var(--surface); display: flex; flex-direction: column; gap: 5px; min-width: 0; }
  .ig .day.out { background: var(--bg); }
  .ig .day.out > * { opacity: .45; }
  .ig .day.today { box-shadow: inset 0 2px 0 var(--ink); }
  .ig .day.over { background: var(--raise); }
  .ig .num { display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: var(--ink2); }
  .ig .num .full { display: none; }
  .ig .add { border: 0; background: none; color: var(--ink2); cursor: pointer; font-size: 16px; line-height: 1; padding: 0 4px; opacity: 0; }
  .ig .day:hover .add, .ig .add:focus-visible { opacity: 1; }
  .ig .chip-post { display: flex; flex-direction: column; gap: 4px; align-items: stretch; text-align: left; border: 0; border-radius: 8px; padding: 4px; background: var(--raise); cursor: pointer; min-width: 0; color: var(--ink); }
  .ig .chip-post[draggable="true"] { cursor: grab; }
  .ig .chip-post[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--accent); }
  .ig .chip-post.skipped, .ig .chip-post.off { opacity: .5; }
  .ig .chip-post.attention .st { color: #ff6b5e; }
  .ig .chip-post img, .ig .nopic { width: 100%; max-width: 92px; height: auto; aspect-ratio: 1; object-fit: cover; border-radius: 5px; background: #3a3a3f; display: block; }
  .ig .tray .chip-post { width: 128px; }
  .ig .txt { display: grid; min-width: 0; font-size: 11px; color: var(--ink2); line-height: 1.35; }
  .ig .txt b { color: var(--ink); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ig .mark { font-style: normal; font-size: 10px; font-weight: 600; padding: 1px 5px; border-radius: 99px; white-space: nowrap; }
  .ig .mark.auto { background: rgba(255,255,255,.12); color: var(--ink2); }
  .ig .mark.yours { background: var(--yours); color: #fff; }
  .ig .day .chip-post.solo { position: relative; flex: 1; min-height: 0; padding: 0; overflow: hidden; }
  .ig .day .chip-post.solo img, .ig .day .chip-post.solo .nopic { position: absolute; inset: 0; width: 100%; max-width: none; height: 100%; aspect-ratio: auto; }
  .ig .day .chip-post.solo .txt { position: absolute; left: 0; right: 0; bottom: 0; padding: 16px 7px 5px; background: linear-gradient(transparent, rgba(0,0,0,.85)); color: #d6d6da; }
  .ig .day .chip-post.solo .txt b { color: #fff; }
  .ig .day .chip-post:not(.solo) { flex: none; flex-direction: row; gap: 6px; }
  .ig .day .chip-post:not(.solo) img, .ig .day .chip-post:not(.solo) .nopic { width: 30px; flex: none; }
  .ig .tray { display: flex; flex-wrap: wrap; gap: 6px; }
  .ig .side { position: fixed; top: 0; right: 0; bottom: 0; width: min(var(--panel), 100%); z-index: 15; overflow-y: auto; padding: 18px 20px 30px; background: var(--surface); border-left: 1px solid var(--line); display: grid; align-content: start; grid-auto-rows: max-content; gap: 12px; }
  .ig .side[hidden] { display: none; }
  .ig .sh { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .ig .sh b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .ig .sh .x { position: static; flex: none; }
  .ig .post { border-radius: 12px; overflow: hidden; background: var(--bg); }
  .ig .btn.busy::before { content: ''; display: inline-block; width: 10px; height: 10px; margin-right: 6px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; vertical-align: -1px; animation: ig-spin .8s linear infinite; }
  @keyframes ig-spin { to { transform: rotate(360deg); } }
  .ig .mark:not(.auto) { display: none; }   /* only automatic posts carry a marker */
  .ig .shot img:not([src]) { visibility: hidden; }   /* an empty picture would draw its own outline */
  ${ALBUM_STYLE}
  .ig .who { display: flex; gap: 10px; align-items: center; padding: 9px 12px; font-size: 14px; }
  .ig .dot { width: 26px; height: 26px; border-radius: 50%; background: #3a3a3c; object-fit: cover; }
  .ig .shot img, .ig .shot video, .ig .shot .nopic { display: block; width: 100%; height: auto; border-radius: 0; }
  .ig .shot [data-fit]:not(.ready) { visibility: hidden; }
  .ig .shot iframe { display: block; width: 100%; border: 0; }
  .ig .shot .drive { position: relative; overflow: hidden; aspect-ratio: 4 / 5; }
  .ig .shot .drive iframe { position: absolute; left: 0; top: 0; width: 200%; height: 200%; transform: scale(.5); transform-origin: 0 0; }
  .ig .shot { overflow: hidden; }
  /* every edge is trimmed so nothing of Instagram's page peeks in; the block covers the pop-up link under the video */
  .ig .shot .clip { position: relative; overflow: hidden; aspect-ratio: 4 / 5; margin: -6px; }
  .ig .shot .clip::after { content: ''; position: absolute; left: 0; bottom: 0; width: 270px; height: 22px; z-index: 1; }
  .ig .shot .clip iframe { position: absolute; left: 0; top: -54px; height: calc(100% + 480px); aspect-ratio: auto; }
  .ig .shot .nopic, .ig .shot img:not([src]) { aspect-ratio: 1; }
  .ig .f { display: grid; gap: 4px; font-size: 12px; color: var(--ink2); min-width: 0; }
  .ig .f .field { flex: none; width: 100%; }
  .ig .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .ig .acts { display: flex; flex-wrap: wrap; gap: 6px; }
  @media (max-width: 800px) {
    .ig .day { min-height: 0; }
    .ig .day .chip-post.solo { position: static; flex: none; padding: 4px; }
    .ig .day .chip-post.solo img, .ig .day .chip-post.solo .nopic { position: static; width: 44px; height: 44px; }
    .ig .day .chip-post.solo .txt { position: static; padding: 0; background: none; color: var(--ink2); }
    .ig .chip-post { flex-direction: row; gap: 10px; align-items: center; }
    .ig .chip-post img, .ig .nopic { width: 44px; flex: none; }
    .ig .tray .chip-post { width: 100%; }
    .ig .week { display: none; }
    .ig .month { grid-template-columns: 1fr; }
    .ig .day { min-height: 0; }
    .ig .day.out, .ig .day.empty-day:not(.today) { display: none; }
    .ig .num .n { display: none; }
    .ig .num .full { display: inline; }
    .ig .add { opacity: 1; }
  }
</style>`;

/* ---------- the planner screen ---------- */
let month = '', selected = '', settingsOpen = false, newDate = '';
let draft = { id: '', fields: {}, chosen: null };   // typed but not saved; survives a redraw
const pictures = new Map();   // own pictures already unlocked, path -> object URL
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STATUS = { scheduled: 'Scheduled', posted: 'Posted', skipped: 'Skipped', attention: 'Needs attention', posting: 'Posting now…', off: 'Not queued' };
// players take the video's own shape, read from its still, so there are no bars around it
// Drive's controls do not fit a small box, so its player is drawn at twice the size and scaled down
const player = (id) => `<div class="drive" data-fit="${driveStill(id)}"><iframe src="${drivePlayer(id)}" title="Video preview" allow="autoplay; fullscreen"></iframe></div>`;
// only the video of Instagram's embed shows: its header and footer are clipped away
const embed = (url, still) => `<div class="clip" data-fit="${esc(still)}"><iframe class="embed" src="${esc(instagramPlayer(url))}" title="Instagram post" allow="autoplay; fullscreen" scrolling="no"></iframe></div>`;
// a player stays hidden until it has its shape and has loaded, so it is never seen changing
const fit = (root) => root.querySelectorAll('[data-fit]').forEach((el) => {
  const shaped = new Promise((done) => {
    const still = new Image();
    still.referrerPolicy = 'no-referrer';
    still.onload = () => { el.style.aspectRatio = `${still.naturalWidth} / ${still.naturalHeight}`; done(); };
    still.onerror = done;
    still.src = el.dataset.fit;
  });
  const frame = el.querySelector('iframe');
  // another site's page paints a moment after it loads; the timer covers one that never says it has
  const loaded = frame && new Promise((done) => { frame.addEventListener('load', () => setTimeout(done, 500)); setTimeout(done, 6000); });
  Promise.all([shaped, loaded]).then(() => el.classList.add('ready'));
});
const KIND = { auto: 'Auto', yours: 'Yours', live: 'Posted' };
const longDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

// an upload is resized for Instagram, keeping its own shape unless another is picked
async function preparePicture(file, shape) {
  const img = await createImageBitmap(file);
  const p = cropPlan(img.width, img.height, shape), c = document.createElement('canvas');
  c.width = p.width; c.height = p.height;
  c.getContext('2d').drawImage(img, p.sx, p.sy, p.sw, p.sh, 0, 0, p.width, p.height);
  let data;
  for (const quality of [.92, .82, .7, .55]) { data = c.toDataURL('image/jpeg', quality); if (data.length < 800000) break; }
  return { url: data, bytes: Uint8Array.from(atob(data.split(',')[1]), (x) => x.charCodeAt(0)) };
}

export async function panel(ctx) {
  const { conn, password, show, coverSrc, esc, toast } = ctx;
  let autopost = ctx.autopost, state = { seededAt: null, posts: {} }, connected = false, planner = { posts: {}, replaced: {} }, locked = '', feed = [];
  const canEdit = Boolean(conn?.token && conn?.repo);
  if (!document.querySelector('#view .ig') && !show('<div class="ig"><div class="loading" role="status" aria-label="Loading"></div></div>')) return;
  if (canEdit) {
    try {
      const [ov, st, token] = await Promise.all([
        readRepoJson(conn, FILE, {}), readRepoJson(conn, 'data/instagram-state.json', state), readRepoJson(conn, 'data/instagram-token.enc.json', null),
      ]);
      autopost = ov.autopost || {}; state = st; connected = Boolean(token);
    } catch (e) { show(`<div class="ig"><div class="pagehead"><h1>Schedule</h1></div><p class="blank">Could not read from GitHub (${esc(e.message)}). Check the connection in Settings, then open Schedule again.</p></div>`); return; }
    try { planner = await readPlanner({ conn, password }); } catch (e) { locked = e.message; }
    // the job writes this; until it has, or without the right password, there is simply nothing extra to show
    try { const file = await readRepoJson(conn, 'data/ig-feed.enc.json', null); if (file && password) feed = (await unlock(file, password)).posts; } catch {}
  }
  const now = Date.now();
  month ||= laDate(now).slice(0, 7);
  const settings = { ...DEFAULTS, ...autopost, releases: autopost.releases || {} };
  const releaseRows = allPosts(queueRows({ live: ctx.releases, upcoming: ctx.upcoming, autopost: settings, state, now, handles: ctx.handles }));
  const list = entries({ releaseRows, planner, state, now, removed: settings.releases, feed, enabled: settings.enabled });
  // only a post still to come can be put back
  const deleted = releaseRows.filter((r) => settings.releases[r.key]?.removed && r.group !== 'posted' && !(r.at && r.at < now));
  const off = canEdit ? '' : 'disabled';
  const ownOff = canEdit && !locked ? '' : 'disabled';

  const source = (e) => (e.video ? driveStill(e.video) : e.image ? pictures.get(e.image) || '' : e.cover ? coverSrc(e.cover) : '');
  const thumb = (e) => (e.image || e.cover || e.video ? `<img ${source(e) ? `src="${esc(source(e))}"` : ''} ${e.image ? `data-pic="${esc(e.image)}"` : ''} referrerpolicy="no-referrer" alt="">` : '<span class="nopic"></span>');
  const chip = (e, extra = '') => `<button type="button" class="chip-post ${e.status} ${extra}" data-id="${esc(e.id)}" draggable="${canEdit && e.draggable}" aria-pressed="${e.id === selected}" title="${esc(e.title)} · ${STATUS[e.status]}">
      ${thumb(e)}<span class="txt"><b>${esc(e.title)}</b><span>${esc(e.time)} <i class="mark ${e.kind}">${KIND[e.kind]}</i></span>${e.status === 'scheduled' || e.kind === 'live' ? '' : `<span class="st">${STATUS[e.status]}</span>`}</span></button>`;
  const byDate = (d) => list.filter((e) => e.date === d);
  const today = laDate(now);
  const cell = (d) => `<div class="day ${d.inMonth ? '' : 'out'} ${d.date === today ? 'today' : ''} ${byDate(d.date).length ? '' : 'empty-day'}" data-date="${d.date}">
      <div class="num"><span class="n">${Number(d.date.slice(8))}</span><span class="full">${longDate(d.date)}</span><button type="button" class="add" data-add="${d.date}" aria-label="New post on ${longDate(d.date)}" ${ownOff}>+</button></div>${byDate(d.date).map((e) => chip(e, byDate(d.date).length === 1 ? 'solo' : '')).join('')}</div>`;
  const title = new Date(month + '-15T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const undated = list.filter((e) => !e.date);
  const coming = list.filter((e) => e.date >= today && ['scheduled', 'attention', 'posting'].includes(e.status)).slice(0, 8);
  const queueRow = (e) => `<button type="button" class="soon-post" data-open="${esc(e.id)}">${thumb(e)}<span><b>${esc(e.title)}</b><small>${esc(longDate(e.date))}, ${esc(e.time)}</small></span><i class="mark ${e.kind}">${KIND[e.kind]}</i></button>`;
  const notes = [
    canEdit ? '' : 'View only. Connect GitHub in Settings.',
    canEdit && !connected ? 'Instagram is not connected yet.' : '',
    locked,
    state.locked ? 'The posting job cannot read your posts. Check that the ADMIN_PASSWORD secret on GitHub matches your admin password.' : '',
  ].filter(Boolean);

  const shown = show(`<div class="ig">${STYLE}
    <div class="pagehead"><h1>Schedule</h1><span class="month-nav"><button class="btn small" id="ig-prev" type="button" aria-label="Previous month">‹</button><b>${title}</b><button class="btn small" id="ig-next" type="button" aria-label="Next month">›</button></span>
      <button class="btn small" id="ig-today" type="button">Today</button><span class="grow"></span>
      <button class="btn" id="ig-settings" type="button" aria-expanded="${settingsOpen}">Auto-post ${settings.enabled ? 'on' : 'off'}</button><button class="btn primary" id="ig-new" type="button" ${ownOff}>+ New post</button></div>
    ${notes.map((n) => `<p class="note warn">${esc(n)}</p>`).join('')}
    <div class="settings" ${settingsOpen ? '' : 'hidden'}><label class="switch"><input type="checkbox" id="ig-on" ${settings.enabled ? 'checked' : ''} ${off}> Auto-post releases</label>
      <label>Default time (Pacific)<input class="field" type="time" id="ig-time" value="${esc(settings.defaultTime)}" ${off}></label>
      <label class="wide">Default release caption<textarea class="field" id="ig-caption" rows="3" ${off}>${esc(settings.caption)}</textarea></label>
      <button class="btn primary" id="ig-save" type="button" ${off}>Save</button>
      ${deleted.length ? `<div class="wide gone"><span>Deleted release posts</span>${deleted.map((r) => `<p>${esc(r.title)}<button class="btn small" type="button" data-restore="${esc(r.key)}" ${off}>Put back</button></p>`).join('')}</div>` : ''}</div>
    <div class="board"><div class="cal">
    <div class="week">${WEEK.map((d) => `<span>${d}</span>`).join('')}</div>
    <div class="month">${monthGrid(month).flat().map(cell).join('')}</div>
    ${undated.length ? `<h4>No date yet</h4><div class="tray">${undated.map((e) => chip(e)).join('')}</div>` : ''}
    </div><div class="upnext"><h4>Up next</h4>${coming.map(queueRow).join('') || '<p class="note">Nothing scheduled.</p>'}</div></div>
    <aside class="side" hidden></aside></div>`);
  if (!shown) return;

  const root = document.querySelector('#view .ig');
  const q = (s, el = root) => el.querySelector(s);
  const all = (s) => root.querySelectorAll(s);
  const again = (more = {}) => panel({ ...ctx, ...more, autopost: ctx.current() });
  // every change goes through here, so a failure is always shown and the screen always matches what was saved
  const run = async (work, done) => {
    try { await work(); } catch (e) { toast(e.message, true); return; }   // leave the screen, and what was typed, as it is
    toast(done);
    await again();
  };
  const patch = (target, changes) => { for (const [k, v] of Object.entries(changes)) if (v === null) delete target[k]; else target[k] = v; return target; };
  const setRelease = async (key, changes) => ctx.setAutopost(await saveAutopost((a) => { a.releases[key] = patch({ ...a.releases[key] }, changes); }, { conn }));
  const setPlanner = (mutate) => savePlanner(mutate, { conn, password });

  // unlock own pictures as they appear
  const fill = () => all('img[data-pic]').forEach(async (img) => {
    const path = img.dataset.pic;
    if (img.getAttribute('src')) return;
    try {
      if (!pictures.has(path)) pictures.set(path, URL.createObjectURL(new Blob([await readPicture(path, { conn, password })], { type: 'image/jpeg' })));
      img.src = pictures.get(path);
    } catch { img.alt = 'Picture unavailable'; }
  });

  const side = q('.side');
  const close = () => { document.body.classList.remove('inspecting'); draft = { id: '', fields: {}, chosen: null }; selected = ''; side.hidden = true; all('.chip-post').forEach((c) => c.setAttribute('aria-pressed', 'false')); };
  const open = () => {
    const isNew = selected === 'new';
    const e = isNew ? { id: 'new', source: 'own', kind: 'yours', status: 'scheduled', date: newDate || today, time: settings.defaultTime, caption: '', title: 'New post', draggable: true } : list.find((x) => x.id === selected);
    if (!e) return close();
    all('.chip-post').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.id === e.id)));
    if (e.source === 'instagram') {   // already out: look, and open it there
      side.hidden = false; document.body.classList.add('inspecting');
      const usernames = [ctx.account, ...Object.values(ctx.handles), ...(feed || []).flatMap((p) => p.names || [])];
      side.innerHTML = `<div class="sh"><span class="note">${esc(longDate(e.date))}, ${esc(e.time)}</span><i class="mark live">Posted</i><span class="grow"></span><button class="x" type="button" data-ig-act="close" aria-label="Close">×</button></div>
        <div class="post"><div class="who"><img class="dot" src="ig-avatar.jpg" alt=""><b>${esc((e.names || [ctx.account]).join(' & '))}</b></div><div class="shot">${e.play ? `<video data-fit="${esc(source(e))}" src="${esc(e.play)}" poster="${esc(source(e))}" controls playsinline preload="none"></video>` : e.reel && instagramPlayer(e.url) ? embed(e.url, source(e)) : thumb(e)}</div></div>
        <p class="said">${esc(mentions(e.caption, usernames))}</p>
        <div class="acts"><a class="btn small" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">Open on Instagram</a></div>`;
      q('[data-ig-act="close"]', side).onclick = close;
      const video = q('.shot video', side);   // a link that has expired or will not play: use Instagram's player
      if (video && instagramPlayer(e.url)) video.onerror = () => { video.parentElement.innerHTML = embed(e.url, source(e)); fit(side); };
      fit(side);
      return;
    }
    const own = e.source === 'own';
    const release = own ? null : releaseRows.find((r) => r.id === e.id);
    const done = ['posted', 'posting'].includes(e.status);
    const lockedEdit = done || !canEdit || (!own && !e.key);
    const dis = lockedEdit ? 'disabled' : '';
    const mineDis = lockedEdit || locked ? 'disabled' : '';
    const standard = () => buildCaption(q('#ig-caption').value.trim() || DEFAULTS.caption, release, { ...ctx.handles, ...typed() });
    const typed = () => Object.fromEntries([...side.querySelectorAll('[data-handle]')].map((i) => [i.dataset.handle, i.value.trim().replace(/^@/, '')]));
    if (draft.id !== e.id) draft = { id: e.id, fields: {}, chosen: null };
    const unsure = /Check Instagram/.test(e.reason);
    const btn = (act, label, extra = '', d = dis) => `<button class="btn small ${extra}" type="button" data-ig-act="${act}" ${d}>${label}</button>`;
    side.hidden = false; document.body.classList.add('inspecting');
    side.innerHTML = `<div class="sh">${done ? `<span class="note">${esc(longDate(e.date))}, ${esc(e.time)}</span>` : `<b>${esc(e.title)}</b>`}<i class="mark ${e.kind}">${KIND[e.kind]}</i><span class="grow"></span><button class="x" type="button" data-ig-act="close" aria-label="Close">×</button></div>
      ${e.status === 'posted' ? '' : `<p class="note">${STATUS[e.status]}${e.reason ? ' · ' + esc(e.reason) : ''}${!own && !e.live ? ' · Not out yet' : ''}</p>`}
      <div class="post"><div class="who"><img class="dot" src="ig-avatar.jpg" alt=""><b id="ig-who">${esc([ctx.account, ...(e.invite || [])].join(' & '))}</b></div>
        <div class="shot" id="ig-frame">${isNew ? '<img id="ig-shot" alt="">' : e.video ? player(e.video) : thumb(e).replace('<img ', '<img id="ig-shot" ')}</div></div>
      <div class="strip" id="ig-strip" hidden></div>
      ${lockedEdit ? '' : `<label class="f">${own ? 'Pictures' : 'Picture'}<input type="file" accept="image/*" id="ig-file" ${own ? 'multiple' : ''} ${mineDis}></label>
      <label class="f" id="ig-crop-row" ${draft.files ? '' : 'hidden'}>Crop<select class="field" id="ig-crop">${Object.entries(SHAPES).map(([k, v]) => `<option value="${k}" ${k === (draft.shape || 'original') ? 'selected' : ''}>${v}</option>`).join('')}</select></label>`}
      ${own && !lockedEdit ? `<label class="f">Or a video (Google Drive link)<input class="field" type="url" id="ig-video" value="${e.video ? esc(driveLink(e.video)) : ''}" placeholder="Shared with anyone with the link" ${mineDis}></label>` : ''}
      ${own && !lockedEdit ? `<label class="f">Invite collaborators<input class="field" id="ig-collab" value="${esc((e.invite || []).join(', '))}" placeholder="usernames, up to 3" autocapitalize="off" autocomplete="off" spellcheck="false" ${mineDis}></label>` : ''}
      ${done ? `<p class="said">${esc(e.caption ?? (release ? buildCaption(settings.caption, release, ctx.handles) : ''))}</p>` : `<label class="f">Caption<textarea class="field" id="ig-text" rows="4" ${mineDis}>${esc(e.caption ?? (release ? buildCaption(settings.caption, release, ctx.handles) : ''))}</textarea></label>
      <div class="two"><label class="f">Date<input class="field" type="date" id="ig-date" value="${e.date}" ${dis}></label><label class="f">Time (Pacific)<input class="field" type="time" id="ig-at" value="${e.time}" ${dis}></label></div>
      ${release ? artistNames(release.artist).map((n) => `<label class="f">${esc(n)} on Instagram<input class="field" data-handle="${esc(n.toLowerCase())}" value="${esc(ctx.handles[n.toLowerCase()] || '')}" placeholder="username, without @" autocapitalize="off" spellcheck="false" ${off}></label>`).join('') : ''}`}
      <div class="acts">${done ? '' : btn('save', isNew ? 'Add to calendar' : 'Save', 'primary')}
        ${isNew ? btn('now', 'Post now', '', lockedEdit || !connected ? 'disabled' : '') : ''}
        ${done || isNew ? '' : unsure ? btn('posted', 'It posted') + btn('again', 'Post again') : btn('now', e.asked ? 'Posting…' : 'Post now', e.asked ? 'busy' : '', e.asked || lockedEdit || !connected || (!own && !e.live) ? 'disabled' : '') + btn('skip', e.status === 'skipped' ? 'Put back' : 'Skip')}
        ${!own && e.kind === 'yours' && !done ? btn('original', 'Use release original', '', mineDis) : ''}
        ${isNew || e.status === 'posting' ? '' : btn('delete', 'Delete', 'danger', !canEdit || (own ? locked : !e.key) ? 'disabled' : '')}</div>`;
    fill();
    fit(side);
    const file = q('#ig-file'), link = q('#ig-video');
    // your own post can hold several pictures, each with its tags; kept in the draft so a redraw loses nothing
    const saved_ = own && !isNew && !e.video ? (e.images || [e.image]).filter(Boolean).map((path) => ({ path, tags: [...(e.tags?.[path] || [])] })) : [];
    const album = () => (draft.album ||= { list: saved_, at: 0 });
    const showAlbum = () => drawAlbum(q('#ig-frame'), q('#ig-strip'), album(), { canEdit: !lockedEdit && !locked, after: fill });
    const prepare = async () => {
      try {
        if (own) {
          let shape = draft.shape || 'original';
          const list = [];
          for (const f of draft.files.slice(0, 20)) {
            list.push({ ...(await preparePicture(f, shape)), tags: [] });
            if (list.length === 1 && shape === 'original') { const one = await createImageBitmap(f); shape = one.width / one.height; }
          }
          draft.chosen = list[0]; draft.album = { list, at: 0 };
          showAlbum();
        } else {
          draft.chosen = await preparePicture(draft.files[0], draft.shape);
          q('#ig-frame').innerHTML = `<img id="ig-shot" src="${draft.chosen.url}" alt="">`;
        }
        if (link) { link.value = ''; delete draft.fields['ig-video']; }   // one or the other
      } catch { draft.files = null; toast('That file is not a picture this browser can read.', true); }
      q('#ig-crop-row').hidden = !draft.files;
    };
    if (file) {
      file.onchange = () => { if (file.files[0]) { draft.files = [...file.files]; prepare(); } };
      q('#ig-crop').onchange = (ev) => { draft.shape = ev.target.value; prepare(); };
    }
    if (own && !e.video && (saved_.length || draft.album)) showAlbum();

    const showVideo = () => {
      const id = driveId(link.value);
      if (!id) return;
      draft.chosen = null; draft.files = null; draft.album = null; q('#ig-strip').hidden = true; if (file) file.value = ''; q('#ig-crop-row').hidden = true;
      q('#ig-frame').innerHTML = player(id);
      fit(side);
    };
    if (link) link.oninput = showVideo;
    const invite = q('#ig-collab');
    const showWho = () => { try { q('#ig-who').textContent = [ctx.account, ...collaborators(invite.value)].join(' & '); } catch {} };   // half-typed names wait
    if (invite) invite.addEventListener('input', showWho);

    // saves everything in the panel; returns the post's id, or null if something is missing
    const saveAll = async () => {
      const date = q('#ig-date').value, time = q('#ig-at').value, caption = q('#ig-text').value.trim();
      if (!date || !time) throw new Error('Set both a date and a time.');
      const moved = date !== e.date || time !== e.time;
      const chosen = draft.chosen;
      if (own) {
        const typedLink = link ? link.value.trim() : '', video = driveId(typedLink);
        const others = invite ? collaborators(invite.value) : e.invite || [];
        if (typedLink && !video) throw new Error('That is not a Google Drive file link. Use Share, then Copy link.');
        const list = video ? [] : album().list;
        if (!video && !list.length) throw new Error('Choose a picture or paste a video link first.');
        const id = isNew ? 'own:' + randomId() : e.key;
        for (const picture of list) picture.path ||= await savePicture(picture.bytes, { conn, password });
        const images = list.map((p) => p.path), image = images[0] || null;
        const tags = Object.fromEntries(list.filter((p) => p.tags.length).map((p) => [p.path, p.tags]));
        await setPlanner((p) => {
          if (!isNew && !p.posts[id]) throw new Error('This post was deleted on another device.');
          p.posts[id] = patch({ ...p.posts[id] }, { date, time, caption, image, images: images.length > 1 ? images : null, tags: Object.keys(tags).length ? tags : null, video: video || null, collaborators: others.length ? others : null, ...(moved ? { now: null, skip: null } : {}) });
        });
        return id;
      }
      const image = chosen ? await savePicture(chosen.bytes, { conn, password }) : null;
      const changedCaption = !locked && caption !== (e.caption ?? buildCaption(settings.caption, release, ctx.handles));
      if (image || changedCaption) await setPlanner((p) => {
        const mine = { ...p.replaced[e.key] };
        if (image) mine.image = image;
        if (changedCaption) { if (caption && caption !== buildCaption(settings.caption, release, { ...ctx.handles, ...typed() })) mine.caption = caption; else delete mine.caption; }
        if (mine.image || mine.caption) p.replaced[e.key] = mine; else delete p.replaced[e.key];
      });
      const names = Object.fromEntries(Object.entries(typed()).filter(([k, v]) => v !== (ctx.handles[k] || '')));
      if (Object.keys(names).length) { ctx.setSite(await saveHandles(names, { conn })); Object.assign(ctx.handles, names); }
      if (moved) await setRelease(e.key, { date, time, now: null, skip: null });
      return e.key;
    };
    const saved = () => { draft = { id: '', fields: {}, chosen: null }; };
    const pastOk = () => { const d = q('#ig-date').value, t = q('#ig-at').value; return !(d && t && e.live !== false && (d !== e.date || t !== e.time || isNew) && isPast(d, t, Date.now())) || confirm('That time has already passed. Within the last 7 days it posts in a few minutes; older than that it waits for Post now. Continue?'); };
    const actions = {
      close: () => close(),
      save: () => pastOk() && run(async () => { selected = await saveAll(); saved(); }, 'Saved.'),
      // grey from the first click, so it is not pressed twice while saving
      now: () => confirm('Post this to Instagram now? It will be public.') && busy(q('[data-ig-act="now"]', side), () => run(async () => {
        const id = await saveAll(), at = new Date().toISOString();
        saved(); selected = id;
        if (own) await setPlanner((p) => { patch(p.posts[id], { now: at, skip: null, resolve: null }); }); else await setRelease(id, { now: at, skip: null, resolve: null });
      }, own ? 'It will post in about 15 to 30 minutes.' : 'It will post in a few minutes.')),
      skip: () => run(async () => {
        const skip = e.status === 'skipped' ? null : true;
        if (own) await setPlanner((p) => { patch(p.posts[e.key], { skip, now: null, resolve: null }); }); else await setRelease(e.key, { skip, now: null, resolve: null });
      }, e.status === 'skipped' ? 'Back on the calendar.' : 'Skipped.'),
      posted: () => resolve('posted', 'Marked as posted.'),
      again: () => confirm('Post this to Instagram again? It will be public.') && run(async () => {
        await saveAll(); saved();   // what is on screen is what goes out
        await mark('retry');
      }, 'It will try again shortly.'),
      original: () => run(async () => { await setPlanner((p) => { delete p.replaced[e.key]; }); delete draft.fields['ig-text']; draft.chosen = null; draft.files = null; }, 'Back to the release’s own cover and caption.'),
      delete: () => confirm(e.status === 'posted' ? 'Delete this from the calendar? It stays on Instagram.' : 'Delete this post from the calendar? It will not be posted.') && run(async () => {
        if (own) await setPlanner((p) => { delete p.posts[e.key]; });
        else {
          await setRelease(e.key, { removed: true, now: null });
          if (e.kind === 'yours' && !locked) await setPlanner((p) => { delete p.replaced[e.key]; });
        }
        close();
      }, 'Deleted.'),
    };
    const busy = async (button, work) => {
      button.disabled = true; button.classList.add('busy'); button.textContent = 'Posting…';
      await work();
      if (button.isConnected) { button.disabled = false; button.classList.remove('busy'); button.textContent = 'Post now'; }   // saving failed
    };
    const resolve = (action, message) => run(() => mark(action), message);
    const mark = async (action) => {
      const value = { action, at: new Date().toISOString() };
      if (own) await setPlanner((p) => { patch(p.posts[e.key], { resolve: value, skip: null }); }); else await setRelease(e.key, { resolve: value, skip: null });
    };
    // put back anything typed before a redraw, and remember what is typed from here on
    side.querySelectorAll('input:not([type=file]), textarea').forEach((i) => {
      const name = i.id || i.dataset.handle;
      if (name in draft.fields) i.value = draft.fields[name];
      i.addEventListener('input', () => { draft.fields[name] = i.value; });
    });
    if (link && draft.fields['ig-video']) showVideo();
    if (invite && 'ig-collab' in draft.fields) showWho();
    if (!own && draft.chosen) { const shot = q('#ig-shot'); if (shot) { shot.removeAttribute('data-pic'); shot.src = draft.chosen.url; } }
    side.querySelectorAll('[data-ig-act]').forEach((b) => (b.onclick = () => actions[b.dataset.igAct]()));
    // the release caption follows the username boxes until you write your own
    if (release && !e.caption && !done) {
      const box = q('#ig-text'), first = box.value;
      side.querySelectorAll('[data-handle]').forEach((i) => (i.oninput = () => { if (box.dataset.typed !== '1') box.value = standard(); }));
      box.oninput = () => { box.dataset.typed = box.value === first ? '' : '1'; };
    }
  };

  all('[data-open]').forEach((b) => (b.onclick = () => { selected = b.dataset.open; open(); }));
  all('[data-restore]').forEach((b) => (b.onclick = () => run(() => setRelease(b.dataset.restore, { removed: null }), 'Back on the calendar.')));
  q('#ig-prev').onclick = () => { month = shiftMonth(month, -1); again(); };
  q('#ig-next').onclick = () => { month = shiftMonth(month, 1); again(); };
  q('#ig-today').onclick = () => { month = today.slice(0, 7); again(); };
  q('#ig-new').onclick = () => { newDate = month === today.slice(0, 7) ? today : month + '-01'; selected = 'new'; open(); };
  q('#ig-settings').onclick = () => { settingsOpen = !settingsOpen; q('.settings').hidden = !settingsOpen; q('#ig-settings').setAttribute('aria-expanded', String(settingsOpen)); };
  q('#ig-save').onclick = () => {
    const enabled = q('#ig-on').checked, defaultTime = q('#ig-time').value || DEFAULTS.defaultTime, caption = q('#ig-caption').value.trim() || DEFAULTS.caption;
    if (enabled && !settings.enabled && !confirm('Turn on auto-post? New releases will be posted to Instagram without asking.')) return;
    run(async () => ctx.setAutopost(await saveAutopost((a) => Object.assign(a, { enabled, defaultTime, caption }), { conn })), 'Saved.');
  };
  all('[data-add]').forEach((b) => (b.onclick = () => { newDate = b.dataset.add; selected = 'new'; open(); }));
  all('.chip-post').forEach((c) => {
    c.onclick = () => { selected = c.dataset.id; open(); };
    c.ondragstart = (ev) => ev.dataTransfer.setData('text/plain', c.dataset.id);
  });
  all('.day').forEach((day) => {
    day.ondragover = (ev) => { ev.preventDefault(); day.classList.add('over'); };
    day.ondragleave = () => day.classList.remove('over');
    day.ondrop = (ev) => {
      ev.preventDefault(); day.classList.remove('over');
      const e = list.find((x) => x.id === ev.dataTransfer.getData('text/plain'));
      if (!e || !canEdit || e.date === day.dataset.date) return;
      const move = moveEntry(e, day.dataset.date, Date.now());
      if (!move || (move.target === 'planner' && locked)) return;
      if (move.past && e.live !== false && !confirm('That day has already passed. Within the last 7 days it posts in a few minutes; older than that it waits for Post now. Move it?')) return;
      run(() => (move.target === 'autopost' ? setRelease(move.key, move.patch) : setPlanner((p) => { if (p.posts[move.key]) patch(p.posts[move.key], move.patch); })), 'Moved to ' + longDate(day.dataset.date) + '.');
    };
  });
  fill();
  if (selected) open();
}
