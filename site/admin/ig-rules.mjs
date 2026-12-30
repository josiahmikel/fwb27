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

export function buildCaption(template, release, handles = {}) {
  const handle = handles[String(release.artist || '').toLowerCase()];
  return String(template || DEFAULTS.caption)
    .replaceAll('{title}', () => release.title || '')
    .replaceAll('{artist}', () => (handle ? '@' + handle : release.artist || ''));
}

const newer = (a, b) => Boolean(a) && Date.parse(a) > (b ? Date.parse(b) : 0);
const out = (action, reason) => (reason ? { action, reason } : { action });

export function decide({ release, key, autopost, entry, now, handles }) {
  const c = autopost.releases?.[key] || {};
  const status = entry?.status;
  const pressed = newer(c.now, entry?.at);   // "Post now" pressed since the last thing that happened
  if (status === 'posted') return out('ignore');
  if (status === 'backlog' && !pressed) return out('ignore');
  const resolved = c.resolve && newer(c.resolve.at, entry?.at) ? c.resolve.action : null;
  if (resolved === 'posted') return out('ignore');
  if (resolved !== 'retry') {
    if (status === 'posting' || status === 'check') return out('hold', 'Check Instagram: it may already have posted.');
    if (c.skip) return out('ignore');
    if (status === 'failed' && entry.attempts >= MAX_ATTEMPTS && !pressed) return out('hold', entry.error || 'Failed 3 times.');
  }
  const forced = Boolean(c.now) || resolved === 'retry';
  const tracked = status === 'queued' || status === 'failed' || c.date || c.time;
  if (!forced && !tracked && (release.date || '') < laDate(now - AUTO_DAYS * DAY)) return out('ignore');
  if (!forced && key.startsWith('id:')) return out('hold', 'No barcode, so it is not posted automatically.');
  if (buildCaption(autopost.caption, release, handles).length > MAX_CAPTION) return out('hold', 'The caption is over 2,200 characters.');
  if (resolved === 'retry') return out('post');
  if (!c.now && !autopost.enabled) return out('wait');
  const due = dueAt(release, autopost, key);
  if (Number.isNaN(due)) return out('hold', 'No release date.');
  if (now < due) return out('wait');
  if (!c.now && now - due > LATE_DAYS * DAY) return out('hold', 'More than 7 days past its time.');
  return out('post');
}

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
