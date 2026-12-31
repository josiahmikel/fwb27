// Instagram posting rules, shared by the admin page (in the browser) and the GitHub job (in Node). No imports.
export const DEFAULTS = { enabled: false, defaultTime: '10:00', caption: '{title} by {artist}, out now. Link in bio.' };
const ZONE = 'America/Los_Angeles';
const DAY = 864e5;
const AUTO_DAYS = 3;       // older finds are never queued by themselves
const LATE_DAYS = 7;       // later than this past its time: wait for the owner
export const MAX_ATTEMPTS = 3;
export const MAX_CAPTION = 2200;

const offsetHours = (ms) => {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, timeZoneName: 'shortOffset' }).formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName').value;
  return Number((name.match(/-?\d+/) || ['-8'])[0]);
};
export function laToUtc(date, time) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const guess = wall - offsetHours(wall) * 3600e3;
  return wall - offsetHours(guess) * 3600e3;
}
export const laDate = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: ZONE });

export function dueAt(release, autopost, key) {
  const c = autopost.releases?.[key] || {};
  if (c.now) return Date.parse(c.now);
  return laToUtc(c.date || release.date, c.time || autopost.defaultTime || DEFAULTS.defaultTime);
}

export const artistNames = (artist) => String(artist || '').split(/,\s*|\s+&\s+/).filter(Boolean);
const tagged = (artist, handles) => {
  const one = (name) => (handles[name.toLowerCase()] ? '@' + handles[name.toLowerCase()] : name);
  if (handles[artist.toLowerCase()]) return one(artist);
  return artist.split(/(,\s*|\s+&\s+)/).map((part, i) => (i % 2 ? part : one(part))).join('');
};

export function buildCaption(template, release, handles = {}) {
  return String(template || DEFAULTS.caption)
    .replaceAll('{title}', () => release.title || '')
    .replaceAll('{artist}', () => tagged(String(release.artist || ''), handles));
}

// A short fingerprint of a release, so one posted under an earlier id is recognised without storing its title.
export function signature(r) {
  const squash = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  let h = 0x811c9dc5;
  for (const ch of `${squash(r.title)}|${squash(r.artist)}|${squash(r.type)}`) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return h.toString(16);
}
export function hasTwin(posts, key, release) {
  const sig = signature(release);
  return Object.entries(posts || {}).some(([k, e]) => k !== key && e.sig === sig && ['posted', 'posting', 'check'].includes(e.status));
}

// Where the square picture for a cover lives on the site. A fingerprint, so the name says nothing about the release.
export function framePath(cover) {
  let h = 0x811c9dc5;
  for (const ch of String(cover).replace(/^\/+/, '')) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return 'ig-square/' + h.toString(16) + '.jpg';
}

const out = (action, reason) => (reason ? { action, reason } : { action });

export function decide({ release, key, autopost, entry, now, handles, twin }) {
  const c = autopost.releases?.[key] || {};
  const status = entry?.status;
  // each "Post now" or "Post again" is acted on once: the job records which one it used (no clock comparisons)
  const pressed = Boolean(c.now) && c.now !== entry?.used;
  if (status === 'posted' || c.removed) return out('ignore');
  if (status === 'backlog' && !pressed && !c.date) return out('ignore');   // a date set by hand brings it back
  const resolved = c.resolve && c.resolve.at !== entry?.usedResolve ? c.resolve.action : null;
  if (resolved === 'posted') return out('ignore');
  if (c.skip && resolved === 'retry') return out('ignore');
  if (resolved !== 'retry') {
    if (status === 'posting' || status === 'check') return out('hold', 'Check Instagram: it may already have posted.');
    if (c.skip) return out('ignore');
    if (status === 'failed' && entry.attempts >= MAX_ATTEMPTS && !pressed) return out('hold', entry.error || 'Failed 3 times.');
  }
  const forced = Boolean(c.now) || resolved === 'retry';
  const tracked = status === 'queued' || status === 'failed' || c.date || c.time;
  if (!forced && !tracked && (release.date || '') < laDate(now - AUTO_DAYS * DAY)) return out('ignore');
  if (!forced && key.startsWith('id:')) return out('hold', 'No barcode, so it is not posted automatically.');
  if (twin && !c.now) return out('hold', 'A release with this title and artist was already posted.');
  if (buildCaption(autopost.caption, release, handles).length > MAX_CAPTION) return out('hold', 'The caption is over 2,200 characters.');
  if (resolved === 'retry') return out('post');
  if (!c.now && !autopost.enabled) return out('wait');
  const due = dueAt(release, autopost, key);
  if (Number.isNaN(due)) return out('hold', 'No release date.');
  if (now < due) return out('wait');
  if (!c.now && now - due > LATE_DAYS * DAY) return out('hold', 'More than 7 days past its time.');
  return out('post');
}

// The owner's own posts go out at their time whether auto-post is on or not.
export function decideOwn({ post, entry, now }) {
  const status = entry?.status;
  const pressed = Boolean(post.now) && post.now !== entry?.used;
  if (status === 'posted') return out('ignore');
  const resolved = post.resolve && post.resolve.at !== entry?.usedResolve ? post.resolve.action : null;
  if (resolved === 'posted') return { action: 'ignore', done: true };
  if (post.skip && resolved === 'retry') return out('ignore');
  if (resolved !== 'retry') {
    if (status === 'posting' || status === 'check') return out('hold', 'Check Instagram: it may already have posted.');
    if (post.skip) return out('ignore');
    if (status === 'failed' && entry.attempts >= MAX_ATTEMPTS && !pressed) return out('hold', entry.error || 'Failed 3 times.');
  }
  if (!post.image && !post.video) return out('hold', 'It has no picture or video.');
  if ((post.caption || '').length > MAX_CAPTION) return out('hold', 'The caption is over 2,200 characters.');
  if (resolved === 'retry') return out('post');
  const due = post.now ? Date.parse(post.now) : laToUtc(post.date, post.time);
  if (Number.isNaN(due)) return out('hold', 'No date.');
  if (now < due) return { action: 'wait', due };
  if (!post.now && now - due > LATE_DAYS * DAY) return out('hold', 'More than 7 days past its time.');
  return out('post');
}

export const isPast = (date, time, now) => laToUtc(date, time) < now;

export function seed(releases, keys, state, now, autopost = {}) {
  if (state.seededAt) return state;
  const at = new Date(now).toISOString(), today = laDate(now), posts = { ...state.posts };
  releases.forEach((r, i) => {
    const c = autopost.releases?.[keys[i]] || {};
    if (c.now || c.date || c.time) return;
    if ((r.date || '') <= today && (!posts[keys[i]] || posts[keys[i]].status === 'queued')) posts[keys[i]] = { status: 'backlog', at };
  });
  return { ...state, seededAt: at, posts };
}
