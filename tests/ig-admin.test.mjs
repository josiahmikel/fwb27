import test from 'node:test';
import assert from 'node:assert/strict';
import { queueRows, allPosts, pickPost } from '../site/admin/ig-rows.mjs';
import { DEFAULTS, laToUtc } from '../site/admin/ig-rules.mjs';
import { readRepoJson, saveOverrides, saveAutopost, saveHandles, isPast } from '../site/admin/instagram.mjs';

const NOW = laToUtc('2027-01-08', '09:00');
const live = (upc, date, more = {}) => ({ id: 'id' + upc, upc, date, title: 'T' + upc, artist: 'a', cover: 'c.jpg', ...more });
const rows = (o = {}) => queueRows({ live: [], upcoming: [], autopost: { ...DEFAULTS, releases: {} }, state: { seededAt: 'x', posts: {} }, now: NOW, ...o });
const keys = (l) => l.map((r) => r.key);

test('a delivered release is queued at 10:00 on its date', () => {
  const [r] = rows({ upcoming: [{ upc: '0777', releaseDate: '2027-01-15', title: 'Next', artists: ['a'] }] }).queue;
  assert.deepEqual([r.key, r.live, r.at], ['upc:777', false, laToUtc('2027-01-15', '10:00')]);
});
test('a delivered release that is already on the site appears once', () => {
  const r = rows({ live: [live('777', '2027-01-08')], upcoming: [{ upc: '0777', releaseDate: '2027-01-08', artists: [] }] });
  assert.deepEqual(keys(r.queue), ['upc:777']);
  assert.equal(r.queue[0].live, true);
});
test('a skipped release stays in the queue so it can be undone', () => {
  const [r] = rows({ live: [live('1', '2027-01-08')], autopost: { ...DEFAULTS, releases: { 'upc:1': { skip: true } } } }).queue;
  assert.equal(r.status, 'skip');
});
test('posted, needing attention, and older releases are separated', () => {
  const r = rows({
    live: [live('1', '2027-01-08'), live('2', '2027-01-08'), live('3', '2027-01-08'), live('4', '2026-05-01')],
    state: { seededAt: 'x', posts: {
      'upc:1': { status: 'posted', at: '2027-01-07T00:00:00Z' },
      'upc:2': { status: 'check', at: '2027-01-07T00:00:00Z' },
      'upc:3': { status: 'failed', attempts: 3, at: '2027-01-07T00:00:00Z', error: 'nope' },
    } },
  });
  assert.deepEqual(keys(r.posted), ['upc:1']);
  assert.deepEqual(keys(r.attention), ['upc:2', 'upc:3']);
  assert.deepEqual(keys(r.others), ['upc:4']);
});
test('before first switch-on, releases already out are not shown as queued', () => {
  const r = rows({ live: [live('1', '2027-01-08'), live('2', '2027-01-09')], state: { seededAt: null, posts: {} } });
  assert.deepEqual([keys(r.queue), keys(r.others)], [['upc:2'], ['upc:1']]);
});
test('the queue is in time order', () => {
  const r = rows({ live: [live('2', '2027-01-20'), live('1', '2027-01-10')] });
  assert.deepEqual(keys(r.queue), ['upc:1', 'upc:2']);
});

const github = (files) => {
  const writes = [], sha = {};
  const fetch = async (url, o = {}) => {
    const name = String(url).split('/contents/')[1].split('?')[0];
    if (o.method === 'PUT') {
      const b = JSON.parse(o.body);
      if (b.sha !== String(sha[name] || 0)) return { ok: false, status: 409, json: async () => ({}) };
      sha[name] = (sha[name] || 0) + 1;
      files[name] = JSON.parse(Buffer.from(b.content, 'base64').toString());
      writes.push([name, b.message]);
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (!(name in files)) return { ok: false, status: 404 };
    const content = Buffer.from(JSON.stringify(files[name])).toString('base64');
    return { ok: true, status: 200, json: async () => ({ content, sha: String(sha[name] || 0) }) };
  };
  return { files, writes, fetch, conn: { repo: 'o/r', token: 't' } };
};
test('reads a repository file, or the fallback when it does not exist', async () => {
  const g = github({ 'a.json': { n: 'é' } });
  assert.deepEqual(await readRepoJson(g.conn, 'a.json', null, g.fetch), { n: 'é' });
  assert.equal(await readRepoJson(g.conn, 'b.json', null, g.fetch), null);
});
test('a release edit keeps the queue settings already on GitHub', async () => {
  const g = github({ 'data/overrides.json': { autopost: { enabled: true } } });
  await saveOverrides({ releases: { x: 1 }, autopost: { enabled: false } }, 'Admin: edit', g);
  assert.deepEqual(g.files['data/overrides.json'], { releases: { x: 1 }, autopost: { enabled: true } });
});
test('two quick queue changes are both kept, and release edits survive', async () => {
  const g = github({ 'data/overrides.json': { releases: { keep: 'é' }, autopost: { releases: {} } } });
  await Promise.all([saveAutopost((a) => { a.releases.A = { skip: true }; }, g), saveAutopost((a) => { a.releases.B = { skip: true }; }, g)]);
  assert.deepEqual(g.files['data/overrides.json'], { releases: { keep: 'é' }, autopost: { releases: { A: { skip: true }, B: { skip: true } } } });
  assert.deepEqual(g.writes[0], ['data/overrides.json', 'Admin: Instagram queue']);
});
test('a post time already passed is recognised', () => {
  assert.equal(isPast('2027-01-08', '08:00', NOW), true);
  assert.equal(isPast('2027-01-08', '10:00', NOW), false);
});
test('a post in progress is not offered for retry', () => {
  const r = rows({ live: [live('1', '2027-01-08')], state: { seededAt: 'x', posts: { 'upc:1': { status: 'posting', at: new Date(NOW - 60000).toISOString() } } } });
  assert.deepEqual([keys(r.attention), r.queue[0].status], [[], 'posting']);
});
test('every post is in one list, most urgent first, each selectable', () => {
  const r = rows({
    live: [live('1', '2027-01-08'), live('2', '2027-01-08'), live('3', '2027-01-08'), live('4', '2026-05-01')],
    upcoming: [{ releaseDate: '2027-02-01', title: 'No code', artists: [] }],
    state: { seededAt: 'x', posts: { 'upc:1': { status: 'posted', at: '2027-01-07T00:00:00Z' }, 'upc:2': { status: 'check', at: '2027-01-07T00:00:00Z' } } },
  });
  const all = allPosts(r);
  assert.deepEqual(all.map((p) => p.group), ['attention', 'queue', 'queue', 'posted', 'others']);
  assert.equal(new Set(all.map((p) => p.id)).size, 5);
  assert.equal(pickPost(all, 'upc:1').key, 'upc:1');
  assert.equal(pickPost(all, 'gone').id, all[0].id);
  assert.equal(pickPost([], 'x'), undefined);
});
test('saving a username keeps the rest of the settings', async () => {
  const g = github({ 'data/overrides.json': { releases: { k: 1 }, site: { slots: 8, instagram: { a: 'x' } } } });
  const site = await saveHandles({ b: 'bee', a: '' }, g);
  assert.deepEqual(site.instagram, { a: '', b: 'bee' });
  assert.deepEqual(g.files['data/overrides.json'], { releases: { k: 1 }, site: { slots: 8, instagram: { a: '', b: 'bee' } } });
});
