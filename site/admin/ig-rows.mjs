// Sorts releases into the lists shown on the admin page's Instagram tab.
import { DEFAULTS, decide, dueAt, laDate, laToUtc } from './ig-rules.mjs';

const bare = (u) => String(u || '').replace(/^0+/, '');
const keyOf = (r) => (bare(r.upc) ? 'upc:' + bare(r.upc) : 'id:' + r.id);

export function queueRows({ live, upcoming, autopost, state, now, handles }) {
  const settings = { ...DEFAULTS, ...autopost, releases: autopost.releases || {} };
  const on = { ...settings, enabled: true };   // the lists show what would happen with auto-post on
  const out = { queue: [], posted: [], attention: [], others: [] };
  const seen = new Set();
  for (const r of live) {
    const key = keyOf(r), entry = state.posts?.[key], c = settings.releases[key] || {};
    seen.add(key);
    const at = r.date || c.now || c.date ? dueAt(r, settings, key) : null;
    const row = { key, title: r.title, artist: r.artist, cover: r.cover, at, live: true, status: entry?.status || '', reason: '' };
    const resolvedPosted = c.resolve?.action === 'posted' && Date.parse(c.resolve.at) > Date.parse(entry?.at || 0);
    if (entry?.status === 'posted' || resolvedPosted) { out.posted.push({ ...row, at: Date.parse(entry?.at || c.resolve.at), status: 'posted' }); continue; }
    const d = decide({ release: r, key, autopost: on, entry, now, handles });
    const unsure = entry?.status === 'check' || entry?.status === 'posting';
    const waitingToBeMarked = !state.seededAt && !c.now && !c.date && !c.time && (r.date || '') <= laDate(now);
    if (c.skip && !unsure) out.queue.push({ ...row, status: 'skip' });
    else if (waitingToBeMarked || d.action === 'ignore') out.others.push(row);
    else if (d.action === 'hold') out.attention.push({ ...row, reason: d.reason });
    else out.queue.push({ ...row, reason: entry?.status === 'failed' ? entry.error : '' });
  }
  for (const r of upcoming) {
    const key = bare(r.upc) ? keyOf(r) : '';
    if (key && seen.has(key)) continue;
    const c = settings.releases[key] || {}, date = c.date || r.releaseDate;
    out.queue.push({
      key, title: r.title, artist: (r.artists || []).join(', '), cover: r.cover, live: false,
      at: date ? laToUtc(date, c.time || settings.defaultTime) : null,
      status: c.skip ? 'skip' : '', reason: key ? '' : 'No barcode yet, so it cannot be queued.',
    });
  }
  out.queue.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  out.posted.sort((a, b) => b.at - a.at);
  return out;
}
