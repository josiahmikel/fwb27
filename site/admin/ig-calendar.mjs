// What goes on which day of the planner.
import { laDate, laToUtc, decideOwn } from './ig-rules.mjs';

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
export function monthGrid(month) {
  const [y, m] = month.split('-').map(Number);
  const first = Date.UTC(y, m - 1, 1), last = Date.UTC(y, m, 0), DAY = 864e5;
  let day = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY;
  const weeks = [];
  while (day <= last) weeks.push(Array.from({ length: 7 }, () => { const date = iso(day); day += DAY; return { date, inMonth: date.startsWith(month) }; }));
  return weeks;
}
export function shiftMonth(month, by) {
  const [y, m] = month.split('-').map(Number);
  return iso(Date.UTC(y, m - 1 + by, 1)).slice(0, 7);
}

export const laTime = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' });

export function entries({ releaseRows, planner, state, now, removed = {}, feed = [], enabled = false }) {
  const list = releaseRows.filter((r) => !removed[r.key]?.removed).map((r) => {
    const mine = planner.replaced?.[r.key];
    const status = r.group === 'posted' ? 'posted' : r.group === 'attention' ? 'attention' : r.status === 'skip' ? 'skipped'
      : r.status === 'posting' ? 'posting' : r.group === 'others' ? 'off' : 'scheduled';
    return {
      id: r.id, key: r.key, source: 'release', kind: mine ? 'yours' : 'auto', status, reason: r.reason || '',
      date: r.at ? laDate(r.at) : '', time: r.at ? laTime(r.at) : '', title: r.title, artist: r.artist, cover: r.cover, live: r.live,
      caption: mine?.caption, image: mine?.image, draggable: Boolean(r.key) && !['posted', 'posting'].includes(status),
    };
  });
  for (const [id, post] of Object.entries(planner.posts || {})) {
    const entry = state.posts?.[id];
    const d = decideOwn({ post, entry, now });
    const publishing = entry?.status === 'posting' && now - Date.parse(entry.at) < 15 * 60e3;
    const status = entry?.status === 'posted' || d.done ? 'posted' : publishing ? 'posting' : d.action === 'hold' ? 'attention' : post.skip ? 'skipped' : 'scheduled';
    list.push({
      id, key: id, source: 'own', kind: 'yours', status, reason: publishing ? '' : d.reason || entry?.error || '', date: post.date, time: post.time,
      title: (post.caption || '').split('\n')[0] || 'Untitled post', artist: '', caption: post.caption, image: post.image, video: post.video, images: post.images, tags: post.tags, invite: post.collaborators, live: true,
      draggable: !['posted', 'posting'].includes(status),
    });
  }
  // asked to go out and not yet picked up by the job
  for (const e of list) {
    const asked = (e.source === 'own' ? planner.posts?.[e.key] : e.source === 'release' ? removed[e.key] : null)?.now;
    if (e.status === 'posting' || (e.status === 'scheduled' && asked && asked !== state.posts?.[e.key]?.used)) e.asked = true;
  }
  // what is really on Instagram wins over the planner's own record of the same post
  // the calendar looks back only at what is really on Instagram, which comes from the feed below: an automatic
  // post whose time has passed is dropped, unless it still needs the owner to look
  const clock = `${laDate(now)} ${laTime(now)}`;
  const gone = (e) => e.source === 'release' && !/Check Instagram/.test(e.reason) && ((e.status === 'posted' && feed.length > 0)
    || (e.kind === 'auto' && e.date && `${e.date} ${e.time}` < clock && (['off', 'skipped'].includes(e.status) || (!enabled && ['scheduled', 'attention'].includes(e.status)))));
  const onFeed = new Set(feed.map((p) => p.id));
  const planned = list.filter((e) => !gone(e) && !(e.status === 'posted' && onFeed.has(state.posts?.[e.key]?.mediaId)));
  for (const p of feed) {
    const at = Date.parse(p.at);
    planned.push({
      id: 'ig:' + p.id, key: null, source: 'instagram', kind: 'live', status: 'posted', reason: '', date: laDate(at), time: laTime(at),
      title: p.caption.split('\n')[0] || 'Instagram post', artist: '', caption: p.caption, cover: p.image, names: p.names, reel: p.reel, play: p.video, url: p.url, draggable: false,
    });
  }
  return planned.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

// Where a move to another day has to be saved. null: this one cannot move.
export function moveEntry(entry, date, now) {
  if (!entry.draggable) return null;
  const own = entry.source === 'own', time = entry.time || '10:00';
  return { target: own ? 'planner' : 'autopost', key: entry.key, patch: { date, ...(own ? {} : { time }), now: null, skip: null, resolve: null }, past: laToUtc(date, time) < now };
}
