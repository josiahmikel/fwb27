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
  const { conn, drawer, coverSrc, esc, toast } = ctx;
  let autopost = ctx.autopost, state = { seededAt: null, posts: {} }, connected = false;
  const canEdit = Boolean(conn?.token && conn?.repo);
  drawer('<div class="sheet card"><h3>Instagram</h3><p class="note">Loading…</p></div>');
  if (canEdit) {
    try {
      const [ov, st, token] = await Promise.all([
        readRepoJson(conn, FILE, {}), readRepoJson(conn, 'data/instagram-state.json', state), readRepoJson(conn, 'data/instagram-token.enc.json', null),
      ]);
      autopost = ov.autopost || {}; state = st; connected = Boolean(token);
    } catch (e) { drawer(`<div class="sheet card"><h3>Instagram</h3><p class="note">Could not read from GitHub: ${esc(e.message)}</p></div>`); return; }
  }
  const settings = { ...DEFAULTS, ...autopost, releases: autopost.releases || {} };
  const lists = queueRows({ live: ctx.releases, upcoming: ctx.upcoming, autopost: settings, state, now: Date.now(), handles: ctx.handles });
  const off = canEdit ? '' : 'disabled';
  const noPost = canEdit && connected ? '' : 'disabled';
  const thumb = (r) => (r.cover ? `<img src="${esc(coverSrc(r.cover))}" alt="" style="width:44px;height:44px;border-radius:6px;object-fit:cover">` : '<span></span>');
  const item = (r, controls) => `<div data-key="${esc(r.key)}" style="display:grid;grid-template-columns:44px minmax(0,1fr);gap:10px;padding:10px 0;border-bottom:1px solid var(--line)">${thumb(r)}
    <div><b>${esc(r.title)}</b> <span class="note">${esc(r.artist)}${r.live ? '' : ' · not out yet'}</span>${r.reason ? `<div class="note">${esc(r.reason)}</div>` : ''}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center">${controls}</div></div></div>`;
  const btn = (act, label, disabled = off) => `<button class="btn small" type="button" data-ig-act="${act}" ${disabled}>${label}</button>`;
  const queued = (r) => item(r, !r.key ? '' : r.status === 'posting' ? '<span class="note">Posting now…</span>' : `<input class="field" type="date" data-ig-date value="${r.at ? laDate(r.at) : ''}" style="width:150px;flex:none" ${off}>
    <input class="field" type="time" data-ig-time value="${r.at ? laTime(r.at) : settings.defaultTime}" style="width:140px;flex:none" ${off}>
    ${btn('time', 'Save time')}
    ${r.status === 'skip' ? '<span class="note">Skipped</span>' + btn('unskip', 'Put back') : btn('skip', 'Skip') + btn('now', 'Post now', r.live ? noPost : 'disabled')}`);
  const attention = (r) => item(r, /Check Instagram/.test(r.reason) ? btn('posted', 'It posted') + btn('again', 'Post again', noPost) : btn('now', 'Post now', noPost) + btn('skip', 'Skip'));
  const section = (title, list, draw, empty) => `<h3>${title}</h3>${list.length ? list.map(draw).join('') : `<p class="note">${empty}</p>`}`;

  drawer(`<div class="sheet card"><h3>Instagram</h3>
    ${canEdit ? '' : '<p class="note" style="margin-bottom:12px">View only. Connect GitHub under Site to change the queue.</p>'}
    ${canEdit && !connected ? '<p class="note" style="margin-bottom:12px">Instagram is not connected yet, so nothing can be posted.</p>' : ''}
    <div class="form"><label>Auto-post</label><label class="switch"><input type="checkbox" id="ig-on" ${settings.enabled ? 'checked' : ''} ${off}> On</label>
      <label>Default time (Pacific)</label><input class="field" type="time" id="ig-time" value="${esc(settings.defaultTime)}" ${off}>
      <label>Caption</label><textarea class="field" id="ig-caption" rows="3" style="height:auto;padding:9px 13px" ${off}>${esc(settings.caption)}</textarea></div>
    <div class="foot"><span class="grow note">{title} and {artist} are filled in for each release.</span><button class="btn primary" id="ig-save" type="button" ${off}>Save</button></div>
    ${lists.attention.length ? section('Needs attention', lists.attention, attention, '') : ''}
    ${section('Queue (Pacific time)', lists.queue, queued, 'Nothing waiting.')}
    ${section('Posted', lists.posted, (r) => item(r, `<span class="note">${laWhen(r.at)}</span>`), 'Nothing posted yet.')}
    ${lists.others.length ? `<h3>Post another release</h3><div style="display:flex;gap:8px"><select class="field" id="ig-other">${lists.others.map((r) => `<option value="${esc(r.key)}">${esc(r.title)} · ${esc(r.artist)}</option>`).join('')}</select>${btn('other', 'Post now', noPost)}</div>` : ''}</div>`);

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
  document.querySelectorAll('#editor [data-ig-act]').forEach((b) => (b.onclick = () => {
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
