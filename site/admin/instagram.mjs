// The admin page's Instagram tab, and the GitHub reading/writing it needs.
import { queueRows } from './ig-rows.mjs';
import { DEFAULTS, laDate, isPast } from './ig-rules.mjs';

export { isPast };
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

const laTime = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' });
const laWhen = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export async function panel(ctx) {
  const { conn, show, coverSrc, esc, toast } = ctx;
  let autopost = ctx.autopost, state = { seededAt: null, posts: {} }, connected = false;
  const canEdit = Boolean(conn?.token && conn?.repo);
  if (!document.querySelector('#view .ig') && !show('<div class="ig"><p class="note">Loading…</p></div>')) return;
  if (canEdit) {
    try {
      const [ov, st, token] = await Promise.all([
        readRepoJson(conn, FILE, {}), readRepoJson(conn, 'data/instagram-state.json', state), readRepoJson(conn, 'data/instagram-token.enc.json', null),
      ]);
      autopost = ov.autopost || {}; state = st; connected = Boolean(token);
    } catch (e) { show(`<div class="ig"><p class="note">Could not read from GitHub: ${esc(e.message)}</p></div>`); return; }
  }
  const settings = { ...DEFAULTS, ...autopost, releases: autopost.releases || {} };
  const lists = queueRows({ live: ctx.releases, upcoming: ctx.upcoming, autopost: settings, state, now: Date.now(), handles: ctx.handles });
  const off = canEdit ? '' : 'disabled';
  const noPost = canEdit && connected ? '' : 'disabled';
  const thumb = (r) => (r.cover ? `<img src="${esc(coverSrc(r.cover))}" alt="">` : '<div class="none">No artwork</div>');
  const item = (r, controls) => `<article data-key="${esc(r.key)}">${thumb(r)}
    <b>${esc(r.title)}</b><span class="note">${esc(r.artist)}${r.live ? '' : ' · not out yet'}</span>${r.reason ? `<span class="note">${esc(r.reason)}</span>` : ''}
    <div class="acts">${controls}</div></article>`;
  const btn = (act, label, disabled = off) => `<button class="btn small" type="button" data-ig-act="${act}" ${disabled}>${label}</button>`;
  const queued = (r) => item(r, !r.key ? '' : r.status === 'posting' ? '<span class="note">Posting now…</span>' : `<input class="field" type="date" data-ig-date value="${r.at ? laDate(r.at) : ''}"  ${off}>
    <input class="field" type="time" data-ig-time value="${r.at ? laTime(r.at) : settings.defaultTime}"  ${off}>
    ${btn('time', 'Save time')}
    ${r.status === 'skip' ? '<span class="note">Skipped</span>' + btn('unskip', 'Put back') : btn('skip', 'Skip') + btn('now', 'Post now', r.live ? noPost : 'disabled')}`);
  const attention = (r) => item(r, /Check Instagram/.test(r.reason) ? btn('posted', 'It posted') + btn('again', 'Post again', noPost) : btn('now', 'Post now', noPost) + btn('skip', 'Skip'));
  const section = (title, list, draw, empty) => `<h3>${title}</h3>${list.length ? `<div class="cards">${list.map(draw).join('')}</div>` : `<p class="note">${empty}</p>`}`;

  const shown = show(`<div class="ig">
    <style>
      .ig { padding: 8px 4px 40px; } .ig h3 { margin: 28px 0 12px; font-size: 15px; }
      .ig .settings { display: flex; flex-wrap: wrap; gap: 14px; align-items: flex-end; padding: 16px; border-radius: 14px; background: #fff; }
      .ig .settings label { display: grid; gap: 4px; font-size: 12px; color: var(--ink2); }
      .ig .settings textarea { height: 38px; padding: 8px 13px; resize: vertical; } .ig .settings .wide { flex: 1; min-width: 220px; }
      .ig .settings .switch { display: inline-flex; height: 38px; align-items: center; color: var(--ink); font-size: 14px; }
      .ig .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 24px 18px; }
      .ig article { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
      .ig article img, .ig article .none { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 10px; background: rgba(0,0,0,.055); display: grid; place-items: center; margin-bottom: 6px; }
      .ig .acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; align-items: center; }
      .ig .acts .field { flex: 1 1 100%; min-width: 0; height: 34px; font-size: 13px; padding: 0 8px; }
    </style>
    ${canEdit ? '' : '<p class="note" style="margin-bottom:12px">View only. Connect GitHub under More to change the queue.</p>'}
    ${canEdit && !connected ? '<p class="note" style="margin-bottom:12px">Instagram is not connected yet.</p>' : ''}
    <div class="settings"><label class="switch"><input type="checkbox" id="ig-on" ${settings.enabled ? 'checked' : ''} ${off}> Auto-post</label>
      <label>Default time (Pacific)<input class="field" type="time" id="ig-time" value="${esc(settings.defaultTime)}" ${off}></label>
      <label class="wide">Post caption<textarea class="field" id="ig-caption" rows="1" ${off}>${esc(settings.caption)}</textarea></label>
      <button class="btn primary" id="ig-save" type="button" ${off}>Save</button></div>
    ${lists.attention.length ? section('Needs attention', lists.attention, attention, '') : ''}
    ${section('Queue', lists.queue, queued, 'Nothing waiting.')}
    ${section('Posted', lists.posted, (r) => item(r, `<span class="note">${laWhen(r.at)}</span>`), 'Nothing posted yet.')}
    ${lists.others.length ? `<h3>Post another release</h3><div style="display:flex;gap:8px;max-width:520px"><select class="field" id="ig-other">${lists.others.map((r) => `<option value="${esc(r.key)}">${esc(r.title)} · ${esc(r.artist)}</option>`).join('')}</select>${btn('other', 'Post now', noPost)}</div>` : ''}</div>`);
  if (!shown) return;

  const save = async (mutate, done) => {
    try { ctx.setAutopost(await saveAutopost(mutate, { conn })); toast(done); }
    catch (e) { toast(e.message, true); }
    await panel({ ...ctx, autopost: ctx.current() });
  };
  const change = (key, patch) => (a) => {
    const c = { ...a.releases[key], ...patch };
    for (const k of Object.keys(c)) if (c[k] === null) delete c[k];
    a.releases[key] = c;
  };
  const q = (s, el = document) => el.querySelector(s);
  if (q('#ig-save')) q('#ig-save').onclick = () => {
    const enabled = q('#ig-on').checked, defaultTime = q('#ig-time').value || DEFAULTS.defaultTime, caption = q('#ig-caption').value.trim() || DEFAULTS.caption;
    if (enabled && !settings.enabled && !confirm('Turn on auto-post? New releases will be posted to Instagram without asking.')) return;
    save((a) => Object.assign(a, { enabled, defaultTime, caption }), 'Saved.');
  };
  document.querySelectorAll('#view [data-ig-act]').forEach((b) => (b.onclick = () => {
    const act = b.dataset.igAct, key = act === 'other' ? q('#ig-other').value : b.closest('[data-key]').dataset.key, at = new Date().toISOString();
    if ((act === 'now' || act === 'again' || act === 'other') && !confirm('Post this cover to Instagram now? It will be public.')) return;
    if (act === 'time') {
      const row = b.closest('[data-key]'), date = q('[data-ig-date]', row).value, time = q('[data-ig-time]', row).value;
      if (!date || !time) { toast('Set both a date and a time.', true); return; }
      const isLive = lists.queue.some((r) => r.key === key && r.live);
      if (isLive && isPast(date, time, Date.now()) && !confirm('That time has already passed, so it will post within minutes. Continue?')) return;
      save(change(key, { date, time, now: null }), 'Post time saved.');
    } else if (act === 'skip') save(change(key, { skip: true, now: null }), 'Skipped.');
    else if (act === 'unskip') save(change(key, { skip: null }), 'Back in the queue.');
    else if (act === 'posted') save(change(key, { resolve: { action: 'posted', at } }), 'Marked as posted.');
    else if (act === 'again') save(change(key, { resolve: { action: 'retry', at }, skip: null }), 'It will post in a few minutes.');
    else save(change(key, { now: at, skip: null }), 'It will post in a few minutes.');
  }));
}
