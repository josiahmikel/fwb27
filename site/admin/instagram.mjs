// The admin page's Instagram tab, and the GitHub reading/writing it needs.
import { queueRows, allPosts, pickPost } from './ig-rows.mjs';
import { DEFAULTS, laDate, isPast, buildCaption, artistNames } from './ig-rules.mjs';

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

// artist usernames are the same ones the Artists panel edits; an empty one switches a built-in username off
export async function saveHandles(handles, deps) {
  const saved = await editOverrides(deps, 'Admin: Instagram username', (current) => ({ ...current, site: { ...current.site, instagram: { ...current.site?.instagram, ...handles } } }));
  return saved.site;
}

const laTime = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' });
const laWhen = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

let selected = '';   // the post being previewed; kept across saves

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
  const posts = allPosts(lists);
  const picture = (r) => (r.cover ? `<img src="${esc(coverSrc(r.cover))}" alt="">` : '<div class="none">No artwork</div>');
  const badge = (r) => (r.group === 'attention' ? 'Needs attention' : r.group === 'posted' ? 'Posted ' + laWhen(r.at) : r.group === 'others' ? 'Not queued'
    : r.status === 'skip' ? 'Skipped' : r.status === 'posting' ? 'Posting now…' : r.at ? laWhen(r.at) : 'No date');
  const tile = (r) => `<button type="button" class="tile" data-id="${esc(r.id)}" aria-pressed="false">${picture(r)}<b>${esc(r.title)}</b><span class="note">${esc(r.artist)}</span><span class="badge ${r.group}">${esc(badge(r))}</span></button>`;
  const btn = (act, label, disabled = off) => `<button class="btn small" type="button" data-ig-act="${act}" ${disabled}>${label}</button>`;
  const controls = (r) => {
    if (r.group === 'posted') return `<span class="note">Posted ${laWhen(r.at)}</span>`;
    if (!r.key) return '';
    if (r.status === 'posting') return '<span class="note">Posting now…</span>';
    if (/Check Instagram/.test(r.reason)) return btn('posted', 'It posted') + btn('again', 'Post again', noPost);
    const queuedAt = r.group === 'queue' && r.at;   // anything else starts from today, ready to be scheduled
    const when = `<input class="field" type="date" data-ig-date value="${laDate(queuedAt || Date.now())}" ${off}><input class="field" type="time" data-ig-time value="${queuedAt ? laTime(r.at) : settings.defaultTime}" ${off}>${btn('time', 'Save time')}`;
    if (r.group === 'others') return when + btn('other', 'Post now', noPost);
    if (r.group === 'attention') return when + btn('now', 'Post now', noPost) + btn('skip', 'Skip');
    return `${when}${r.status === 'skip' ? '<span class="note">Skipped</span>' + btn('unskip', 'Put back') : btn('skip', 'Skip') + btn('now', 'Post now', r.live ? noPost : 'disabled')}`;
  };
  // how it will look on Instagram: account, cover, caption
  const preview = (r) => `<div class="edit" data-key="${esc(r.key)}">${r.reason ? `<p class="note">${esc(r.reason)}</p>` : ''}${r.live ? '' : '<p class="note">Not out yet.</p>'}<div class="acts">${controls(r)}</div></div>
    <div class="post" data-key="${esc(r.key)}">
      <div class="who"><span class="dot"></span><b>${esc(ctx.account)}</b></div>${picture(r)}
      <p class="cap"><b>${esc(ctx.account)}</b> <span id="ig-cap"></span></p></div>
    <div class="names">${artistNames(r.artist).map((n) => `<label class="handle">${esc(n)} on Instagram<span class="at">@<input class="field" data-handle="${esc(n.toLowerCase())}" value="${esc(ctx.handles[n.toLowerCase()] || '')}" placeholder="username" autocapitalize="off" spellcheck="false" ${off}></span></label>`).join('')}
      <div class="acts">${btn('handles', 'Save username')}</div></div>`;

  const shown = show(`<div class="ig">
    <style>
      .ig { padding: 8px 4px 40px; }
      .ig .settings { display: flex; flex-wrap: wrap; gap: 14px; align-items: flex-end; padding: 16px; border-radius: 14px; background: #fff; }
      .ig .settings label { display: grid; gap: 4px; font-size: 12px; color: var(--ink2); }
      .ig h3 { margin: 4px 0 10px; font-size: 15px; } .ig .handle { display: grid; gap: 4px; margin-top: 14px; font-size: 12px; color: var(--ink2); } .ig .at { display: flex; align-items: center; gap: 6px; font-size: 14px; } .ig .at .field { height: 34px; }
      .ig .settings textarea { height: auto; padding: 8px 13px; resize: vertical; } .ig .settings .wide { flex: 1; min-width: 220px; }
      .ig .settings .switch { display: inline-flex; height: 38px; align-items: center; color: var(--ink); font-size: 14px; }
      .ig .split { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 24px; margin-top: 20px; align-items: start; }
      .ig .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 18px 12px; }
      .ig .tile { display: flex; flex-direction: column; gap: 2px; min-width: 0; text-align: left; border: 0; background: none; padding: 6px; border-radius: 12px; cursor: pointer; }
      .ig .tile[aria-pressed="true"] { background: #fff; box-shadow: 0 0 0 2px var(--accent); }
      .ig img, .ig .none { width: 100%; height: auto; aspect-ratio: 1; object-fit: cover; background: rgba(0,0,0,.055); display: grid; place-items: center; }
      .ig .tile img, .ig .tile .none { border-radius: 8px; margin-bottom: 4px; }
      .ig .badge { font-size: 12px; color: var(--ink2); } .ig .badge.attention { color: #c0392b; }
      .ig .side { position: sticky; top: 12px; max-height: calc(100vh - 24px); overflow-y: auto; }
      .ig .post { background: #fff; border-radius: 14px; overflow: hidden; box-shadow: 0 0 0 .5px rgba(0,0,0,.1); }
      .ig .who { display: flex; gap: 10px; align-items: center; padding: 10px 14px; font-size: 14px; }
      .ig .dot { width: 30px; height: 30px; border-radius: 50%; background: #d8d8de; }
      .ig .post img { aspect-ratio: 4 / 5; object-fit: contain; background: #fff; padding: 0 3.7%; box-sizing: border-box; }
      .ig .cap { padding: 12px 14px 16px; font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
      .ig .edit { padding: 0 2px 12px; } .ig .names { padding: 0 2px 4px; } .ig .acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; align-items: center; }
      .ig .acts .field { flex: 1 1 140px; min-width: 0; height: 34px; font-size: 13px; padding: 0 8px; }
      @media (max-width: 800px) { .ig .split { grid-template-columns: 1fr; } .ig .side { position: static; order: -1; } }
    </style>
    ${canEdit ? '' : '<p class="note" style="margin-bottom:12px">View only. Connect GitHub under More to change the queue.</p>'}
    ${canEdit && !connected ? '<p class="note" style="margin-bottom:12px">Instagram is not connected yet.</p>' : ''}
    <h3>All posts</h3>
    <div class="settings"><label class="switch"><input type="checkbox" id="ig-on" ${settings.enabled ? 'checked' : ''} ${off}> Auto-post</label>
      <label>Default time (Pacific)<input class="field" type="time" id="ig-time" value="${esc(settings.defaultTime)}" ${off}></label>
      <label class="wide">Post caption<textarea class="field" id="ig-caption" rows="3" ${off}>${esc(settings.caption)}</textarea></label>
      <button class="btn primary" id="ig-save" type="button" ${off}>Save</button></div>
    <div class="split"><div class="cards">${posts.map(tile).join('') || '<p class="note">No releases yet.</p>'}</div><div class="side"></div></div></div>`);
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
  const act_ = (b) => {
    const act = b.dataset.igAct, key = b.closest('[data-key]').dataset.key, at = new Date().toISOString();
    if ((act === 'now' || act === 'again' || act === 'other') && !confirm('Post this cover to Instagram now? It will be public.')) return;
    if (act === 'time') {
      const row = b.closest('[data-key]'), date = q('[data-ig-date]', row).value, time = q('[data-ig-time]', row).value;
      if (!date || !time) { toast('Set both a date and a time.', true); return; }
      const isLive = posts.some((r) => r.key === key && r.live);
      if (isLive && isPast(date, time, Date.now()) && !confirm('That time has already passed, so it will post within minutes. Continue?')) return;
      save(change(key, { date, time, now: null, skip: null }), 'Post time saved.');
    } else if (act === 'skip') save(change(key, { skip: true, now: null }), 'Skipped.');
    else if (act === 'unskip') save(change(key, { skip: null }), 'Back in the queue.');
    else if (act === 'posted') save(change(key, { resolve: { action: 'posted', at } }), 'Marked as posted.');
    else if (act === 'again') save(change(key, { resolve: { action: 'retry', at }, skip: null }), 'It will post in a few minutes.');
    else save(change(key, { now: at, skip: null }), 'It will post in a few minutes.');
  };

  const draw = () => {
    const post = pickPost(posts, selected);
    if (!post) return;
    selected = post.id;
    document.querySelectorAll('#view .tile').forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.id === post.id)));
    q('#view .side').innerHTML = preview(post);
    caption(post);
    document.querySelectorAll('#view [data-ig-act]').forEach((b) => (b.onclick = () => (b.dataset.igAct === 'handles' ? saveNames() : act_(b))));
    document.querySelectorAll('#view [data-handle]').forEach((i) => (i.oninput = () => caption(post)));
  };
  const typed = () => Object.fromEntries([...document.querySelectorAll('#view [data-handle]')].map((i) => [i.dataset.handle, i.value.trim().replace(/^@/, '')]));
  const saveNames = async () => {
    const changed = Object.fromEntries(Object.entries(typed()).filter(([k, v]) => v !== (ctx.handles[k] || '')));
    if (!Object.keys(changed).length) return;
    try { ctx.setSite(await saveHandles(changed, { conn })); toast('Username saved.'); }
    catch (e) { toast(e.message, true); return; }
    await panel({ ...ctx, autopost: ctx.current(), handles: { ...ctx.handles, ...changed } });
  };
  // follows the caption and username boxes as you type
  const caption = (post) => { q('#ig-cap').textContent = buildCaption(q('#ig-caption').value.trim() || DEFAULTS.caption, post, { ...ctx.handles, ...typed() }); };
  q('#ig-caption').oninput = () => { const post = pickPost(posts, selected); if (post) caption(post); };
  document.querySelectorAll('#view .tile').forEach((t) => (t.onclick = () => { selected = t.dataset.id; draw(); }));
  draw();
}
