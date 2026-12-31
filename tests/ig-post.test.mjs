import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runJob } from '../scripts/instagram-post.mjs';
import { laToUtc, framePath } from '../site/admin/ig-rules.mjs';
import { lock, lockBytes } from '../site/admin/ig-crypto.mjs';

const NOW = laToUtc('2027-01-08', '10:00');
const REL = { id: 'a1', title: 'Secret Song', artist: 'Hidden Artist', date: '2027-01-08', upc: '0123', cover: 'https://img.example/a.jpg' };

async function setup({ releases = [REL], autopost = { enabled: true }, releaseEdits = {}, state = { seededAt: '2027-01-01T00:00:00Z', posts: {} }, pending = '' } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ig-'));
  const put = async (p, v) => { await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true }); await fs.writeFile(path.join(root, p), typeof v === 'string' ? v : JSON.stringify(v)); };
  await put('config.json', { siteUrl: 'https://friendswithbears.com', artists: [] });
  await put('data/overrides.json', { autopost, releases: releaseEdits });
  await put('site/data/releases.json', { releases });
  await put('data/pending-upcs.txt', pending);
  if (state) await put('data/instagram-state.json', state);
  const calls = [], saved = [];
  let current = state;
  const api = {
    createContainer: async (url, caption) => { calls.push(['container', url, caption]); return 'c1'; },
    waitReady: async () => {},
    publish: async () => { calls.push(['publish']); return 'm1'; },
  };
  const save = async (s) => {
    current = structuredClone(s);
    saved.push(current);
    calls.push(['save', current.posts['upc:123']?.status]);
    await put('data/instagram-state.json', current);
  };
  const go = (o = {}) => runJob({ root, now: NOW, api, save, reachable: async () => true, liveKeys: async () => new Set(['upc:123']), ...o });
  return { root, calls, saved, api, go, state: () => current, count: (n) => calls.filter((c) => c[0] === n).length };
}

test('posts once', async () => {
  const t = await setup();
  await t.go(); await t.go();
  assert.equal(t.count('publish'), 1);
  assert.equal(t.state().posts['upc:123'].status, 'posted');
});
test('the marker is saved before publishing', async () => {
  const t = await setup();
  await t.go();
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'container').map((c) => c.join(':')), ['save:posting', 'publish', 'save:posted']);
});
test('nothing publishes when the marker cannot be saved', async () => {
  const t = await setup();
  await assert.rejects(t.go({ save: async () => { throw new Error('push rejected'); } }));
  assert.equal(t.count('publish'), 0);
});
test('a publish error becomes "check" and is not retried', async () => {
  const t = await setup();
  let tries = 0;
  t.api.publish = async () => { tries++; throw new Error('boom'); };
  const r = await t.go(); await t.go();
  assert.equal(t.state().posts['upc:123'].status, 'check');
  assert.equal(tries, 1);
  assert.deepEqual(r.failed, ['upc:123']);
});
test('a processing error counts an attempt', async () => {
  const t = await setup();
  t.api.waitReady = async () => { throw new Error('bad image of Secret Song'); };
  await t.go();
  assert.equal(t.state().posts['upc:123'].status, 'failed');
  assert.equal(t.state().posts['upc:123'].attempts, 1);
  assert.ok(!JSON.stringify(t.state()).includes('Secret Song'));
});
test('an unreachable cover waits without using an attempt', async () => {
  const t = await setup();
  await t.go({ reachable: async () => false });
  assert.equal(t.count('container') + t.count('publish'), 0);
  assert.equal(t.state().posts['upc:123'].status, 'queued');
  assert.match(t.state().posts['upc:123'].error, /cover/);
});
test('an uploaded cover uses the site address, and edits apply', async () => {
  const t = await setup({ releaseEdits: { 'upc:123': { cover: 'covers/x.jpg', title: 'Renamed' } } });
  await t.go();
  const c = t.calls.find((x) => x[0] === 'container');
  assert.equal(c[1], 'https://friendswithbears.com/' + framePath('covers/x.jpg'));
  assert.match(c[2], /^Renamed by Hidden Artist/);
});
test('a hidden release is not posted', async () => {
  const t = await setup({ releaseEdits: { 'upc:123': { hidden: true } } });
  await t.go();
  assert.equal(t.count('publish'), 0);
});
test('the first enabled run posts nothing from the back catalog', async () => {
  const t = await setup({ state: null });
  await t.go();
  assert.equal(t.count('publish'), 0);
  assert.equal(t.state().posts['upc:123'].status, 'backlog');
});
test('delivered releases are tracked by barcode', async () => {
  const t = await setup({ releases: [], pending: '# c\n0999 2027-02-01\n' });
  await t.go();
  assert.equal(t.state().posts['upc:999'].status, 'queued');
});
test('"it posted" is recorded', async () => {
  const t = await setup({
    state: { seededAt: 'x', posts: { 'upc:123': { status: 'check', at: '2027-01-08T00:00:00Z' } } },
    autopost: { enabled: true, releases: { 'upc:123': { resolve: { action: 'posted', at: '2027-01-08T01:00:00Z' } } } },
  });
  await t.go();
  assert.equal(t.state().posts['upc:123'].status, 'posted');
  assert.equal(t.count('publish'), 0);
});
test('a dry run calls neither Instagram nor save', async () => {
  const t = await setup();
  const r = await t.go({ dryRun: true });
  assert.equal(t.calls.length, 0);
  assert.deepEqual(r.posted, ['upc:123']);
});
test('saved results hold no titles or artists', async () => {
  const t = await setup();
  await t.go();
  const text = JSON.stringify(t.saved);
  assert.ok(!text.includes('Secret Song') && !text.includes('Hidden Artist'));
});
test('a release not yet on the public site waits', async () => {
  const t = await setup();
  await t.go({ liveKeys: async () => new Set() });
  assert.equal(t.calls.length, 0);
});
test('a barcode arriving later does not post the release again', async () => {
  const t = await setup({ releases: [{ ...REL, upc: '' }], releaseEdits: {}, autopost: { enabled: true, releases: { 'id:a1': { now: '2027-01-08T17:00:00Z' } } } });
  await t.go({ liveKeys: async () => new Set(['id:a1']) });
  assert.equal(t.count('publish'), 1);
  await fs.writeFile(path.join(t.root, 'site/data/releases.json'), JSON.stringify({ releases: [REL] }));
  await t.go();
  assert.equal(t.count('publish'), 1);
});
test('Skip pressed while the image is processing stops the post', async () => {
  const t = await setup();
  t.api.waitReady = async () => { await fs.writeFile(path.join(t.root, 'data/overrides.json'), JSON.stringify({ autopost: { enabled: true, releases: { 'upc:123': { skip: true } } } })); };
  await t.go();
  assert.equal(t.count('publish'), 0);
  assert.equal(t.state().posts['upc:123'], undefined);
});

/* ---------- the owner's own posts ---------- */
const PW = 'a long test password';
const OWN = { date: '2027-01-08', time: '10:00', caption: 'Show on Friday', image: 'data/planner/abc.json' };
async function plan(t, { posts = { 'own:1': OWN }, replaced = {} } = {}) {
  const put = async (p, v) => { await fs.mkdir(path.dirname(path.join(t.root, p)), { recursive: true }); await fs.writeFile(path.join(t.root, p), JSON.stringify(v)); };
  await put('data/planner.enc.json', { ...(await lock({ posts, replaced }, PW, 1000)), replacedKeys: Object.keys(replaced) });
  await put('data/planner/abc.json', await lockBytes(new Uint8Array([1, 2, 3]), PW, 1000));
  return put;
}
const ownRun = (t, o = {}) => t.go({ password: PW, deploy: async () => { t.calls.push(['deploy']); }, publishFile: async () => {}, ...o });
const PUBLIC = 'https://friendswithbears.com/ig-own/abc.jpg';

test('an own post goes out with auto-post off, once, and its public picture is removed', async () => {
  const t = await setup({ releases: [], autopost: { enabled: false } });
  await plan(t);
  await ownRun(t); await ownRun(t);
  assert.equal(t.count('publish'), 1);
  assert.deepEqual(t.calls.find((c) => c[0] === 'container').slice(1), [PUBLIC, 'Show on Friday']);
  assert.equal(t.state().posts['own:1'].status, 'posted');
  assert.ok(!JSON.stringify(t.saved).includes('Show on Friday'));
  await assert.rejects(fs.access(path.join(t.root, 'site/ig-own/abc.jpg')));
});
test('a picture that is not public yet is put up and the site deployed, then posted later', async () => {
  const t = await setup({ releases: [] });
  await plan(t);
  await ownRun(t, { reachable: async () => false });
  assert.equal(t.count('publish'), 0);
  assert.equal(t.count('deploy'), 1);
  assert.deepEqual([...await fs.readFile(path.join(t.root, 'site/ig-own/abc.jpg'))], [1, 2, 3]);
  await ownRun(t, { reachable: async () => false });
  assert.equal(t.count('deploy'), 2);   // still not public, so the deploy is tried again
  await ownRun(t);
  assert.equal(t.count('publish'), 1);
});
test('future, skipped and long overdue own posts do not go out', async () => {
  const t = await setup({ releases: [] });
  await plan(t, { posts: { 'own:1': { ...OWN, date: '2027-02-01' }, 'own:2': { ...OWN, skip: true }, 'own:3': { ...OWN, date: '2026-12-01' } } });
  const r = await ownRun(t);
  assert.equal(t.count('publish'), 0);
  assert.deepEqual(r.held, ['own:3']);
});
test('a post deleted while the picture is processing does not publish', async () => {
  const t = await setup({ releases: [] });
  await plan(t);
  t.api.waitReady = async () => { await plan(t, { posts: {} }); };
  await ownRun(t);
  assert.equal(t.count('publish'), 0);
  assert.equal(t.state().posts['own:1'], undefined);
});
test('without the password own posts wait, and a replaced release is held rather than posted with the original', async () => {
  const t = await setup();
  await plan(t, { replaced: { 'upc:123': { caption: 'Mine' } } });
  const r = await ownRun(t, { password: undefined });
  assert.equal(t.count('publish'), 0);
  assert.ok(r.held.includes('upc:123'));
  assert.equal(t.state().locked, true);
});
test('a replaced release posts your picture and caption', async () => {
  const t = await setup();
  await plan(t, { posts: {}, replaced: { 'upc:123': { caption: 'Mine', image: 'data/planner/abc.json' } } });
  await ownRun(t);
  assert.deepEqual(t.calls.find((c) => c[0] === 'container').slice(1), [PUBLIC, 'Mine']);
});

test('a skip pressed after "Post again" wins', async () => {
  const t = await setup({ releases: [], state: { seededAt: 'x', posts: { 'own:1': { status: 'check', at: '2027-01-08T00:00:00Z' } } } });
  await plan(t, { posts: { 'own:1': { ...OWN, skip: true, resolve: { action: 'retry', at: 'r1' } } } });
  await ownRun(t);
  assert.equal(t.count('publish'), 0);
});
test('a skip pressed after "Post again" wins for a release too', async () => {
  const t = await setup({ autopost: { enabled: true, releases: { 'upc:123': { skip: true, resolve: { action: 'retry', at: 'r1' } } } }, state: { seededAt: '2027-01-01T00:00:00Z', posts: { 'upc:123': { status: 'check', at: '2027-01-08T00:00:00Z' } } } });
  await t.go();
  assert.equal(t.count('publish'), 0);
});
test('a picture put up early is taken down when the plan changes', async () => {
  const t = await setup({ releases: [] });
  await plan(t);
  await ownRun(t, { reachable: async () => false });
  await plan(t, { posts: {} });
  await ownRun(t);
  await assert.rejects(fs.access(path.join(t.root, 'site/ig-own/abc.jpg')));
});
test('a failed deploy does not stop the other posts', async () => {
  const t = await setup();
  await plan(t);
  await ownRun(t, { deploy: async () => { throw new Error('502'); }, reachable: async (u) => !u.includes('ig-own') });
  assert.equal(t.count('publish'), 1);
});

test('an own video goes out from its Drive link, with no site deploy', async () => {
  const t = await setup({ releases: [], autopost: { enabled: false } });
  await plan(t, { posts: { 'own:v': { date: '2027-01-08', time: '10:00', caption: 'Clip', video: 'drive-id' } }, replaced: {} });
  const asked = [];
  t.api.createVideo = async (bytes, caption) => { asked.push([bytes.length, caption]); return 'c2'; };
  let deploys = 0;
  await t.go({ password: PW, video: async (id) => { asked.push(id); return new Uint8Array(5); }, deploy: async () => { deploys++; } });
  assert.deepEqual(asked, ['drive-id', [5, 'Clip']]);
  assert.equal(t.state().posts['own:v'].status, 'posted');
  assert.equal(deploys, 0);
});

test('an own post carries its collaborators to Instagram', async () => {
  const t = await setup({ releases: [], autopost: { enabled: false } });
  await plan(t, { posts: { 'own:v': { date: '2027-01-08', time: '10:00', caption: 'Clip', video: 'drive-id', collaborators: ['friend'] } }, replaced: {} });
  const asked = [];
  t.api.createVideo = async (bytes, caption, others) => { asked.push(others); return 'c2'; };
  await t.go({ password: PW, video: async () => new Uint8Array(5) });
  assert.deepEqual(asked, [['friend']]);
});

test('an own carousel goes out once all its pictures are up, then they all come down', async () => {
  const t = await setup({ releases: [], autopost: { enabled: false } });
  const tags = { 'data/planner/def.json': [{ username: 'friend', x: .1, y: .2 }] };
  const put = await plan(t, { posts: { 'own:c': { date: '2027-01-08', time: '10:00', caption: 'Set', image: 'data/planner/abc.json', images: ['data/planner/abc.json', 'data/planner/def.json'], tags } }, replaced: {} });
  await put('data/planner/def.json', await lockBytes(new Uint8Array([4]), PW, 1000));
  const asked = [];
  t.api.createCarousel = async (items, caption) => { asked.push([items, caption]); return 'c9'; };
  await ownRun(t);
  assert.deepEqual(asked, [[[{ url: PUBLIC, tags: undefined }, { url: PUBLIC.replace('abc', 'def'), tags: tags['data/planner/def.json'] }], 'Set']]);
  assert.equal(t.state().posts['own:c'].status, 'posted');
  assert.deepEqual(await fs.readdir(path.join(t.root, 'site/ig-own')), []);
});
test('a picture post waits for the deploy and goes out in the same run', async () => {
  const t = await setup({ releases: [] });
  await plan(t);
  let waits = 0;
  await ownRun(t, { reachable: async () => waits >= 2, pause: async () => { waits++; } });
  assert.equal(waits, 2);
  assert.equal(t.count('publish'), 1);
  assert.equal(t.count('deploy'), 2);   // one to put the picture up, one to take it down again
});

const RAW = (file) => 'https://raw.example/main/' + file;
test('a picture is taken straight from GitHub, with no wait for the website', async () => {
  const t = await setup({ releases: [] });
  await plan(t);
  const asked = [];
  t.api.createContainer = async (url) => { asked.push([url, t.count('deploy')]); return 'c1'; };
  await ownRun(t, { rawUrl: RAW, reachable: async (u) => u.startsWith('https://raw.example/') });
  assert.deepEqual(asked, [[RAW('site/ig-own/abc.jpg'), 0]]);
  assert.equal(t.state().posts['own:1'].status, 'posted');
});
test('when Instagram will not take the GitHub address, the website’s is used', async () => {
  const t = await setup({ releases: [] });
  await plan(t);
  const asked = [];
  t.api.createContainer = async (url) => { asked.push(url); if (url.startsWith('https://raw.')) throw new Error('media could not be fetched'); return 'c1'; };
  await ownRun(t, { rawUrl: RAW });
  assert.deepEqual(asked, [RAW('site/ig-own/abc.jpg'), PUBLIC]);
  assert.equal(t.state().posts['own:1'].status, 'posted');
});
