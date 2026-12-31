import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, laToUtc, dueAt, decide, buildCaption, seed, signature, hasTwin, artistNames } from '../site/admin/ig-rules.mjs';

const R = { title: 'Song', artist: 'creaturethief', date: '2027-01-08', upc: '123' };
const on = { ...DEFAULTS, enabled: true, releases: {} };
const at = (d, t) => laToUtc(d, t);
const iso = (d, t) => new Date(at(d, t)).toISOString();
const run = (o = {}) => decide({ release: R, key: 'upc:123', autopost: on, entry: undefined, now: at('2027-01-08', '10:00'), ...o });
const cfg = (c, base = on) => ({ ...base, releases: { 'upc:123': c } });

test('LA time, winter and summer', () => {
  assert.equal(iso('2027-01-08', '10:00'), '2027-01-08T18:00:00.000Z');
  assert.equal(iso('2027-07-09', '10:00'), '2027-07-09T17:00:00.000Z');
});
test('daylight saving days keep the clock time', () => {
  assert.equal(iso('2027-03-14', '10:00'), '2027-03-14T17:00:00.000Z');
  assert.equal(iso('2027-11-07', '10:00'), '2027-11-07T18:00:00.000Z');
});
test('a set date and time replace the default', () => {
  assert.equal(dueAt(R, cfg({ date: '2027-01-09', time: '18:30' }), 'upc:123'), at('2027-01-09', '18:30'));
});
test('waits, then posts', () => {
  assert.equal(run({ now: at('2027-01-08', '09:59') }).action, 'wait');
  assert.equal(run().action, 'post');
});
test('off waits, but Post now still posts', () => {
  const off = { ...on, enabled: false };
  assert.equal(run({ autopost: off }).action, 'wait');
  assert.equal(run({ autopost: cfg({ now: iso('2027-01-08', '09:00') }, off) }).action, 'post');
});
test('skip, posted and backlog never post', () => {
  assert.equal(run({ autopost: cfg({ skip: true }) }).action, 'ignore');
  for (const status of ['posted', 'backlog']) assert.equal(run({ entry: { status } }).action, 'ignore');
});
test('Post now can post a back catalog release, never a posted one', () => {
  const autopost = cfg({ now: iso('2027-01-08', '09:00') });
  assert.equal(run({ autopost, entry: { status: 'backlog', at: iso('2027-01-01', '10:00') } }).action, 'post');
  assert.equal(run({ autopost, entry: { status: 'posted' } }).action, 'ignore');
});
test('an unconfirmed post is held until the owner resolves it', () => {
  const entry = { status: 'check', at: iso('2027-01-08', '09:00') };
  assert.equal(run({ entry }).action, 'hold');
  assert.equal(run({ entry: { ...entry, status: 'posting' } }).action, 'hold');
  assert.equal(run({ entry, autopost: cfg({ now: iso('2027-01-08', '09:30') }) }).action, 'hold');
  assert.equal(run({ entry, autopost: cfg({ resolve: { action: 'retry', at: iso('2027-01-08', '09:30') } }) }).action, 'post');
  assert.equal(run({ entry, autopost: cfg({ resolve: { action: 'posted', at: iso('2027-01-08', '09:30') } }) }).action, 'ignore');
  assert.equal(run({ entry, autopost: cfg({ resolve: { action: 'retry', at: 'r1' } }) }).action, 'post');
  // a request is used once, whatever the clocks say
  assert.equal(run({ entry: { ...entry, usedResolve: '2099-01-01T00:00:00Z' }, autopost: cfg({ resolve: { action: 'retry', at: '2099-01-01T00:00:00Z' } }) }).action, 'hold');
});
test('old discovery is ignored, tracked late release is held, Post now lifts it', () => {
  const now = at('2027-01-20', '12:00');
  assert.equal(run({ now }).action, 'ignore');
  assert.equal(run({ now, entry: { status: 'queued' } }).action, 'hold');
  assert.equal(run({ now, entry: { status: 'queued' }, autopost: cfg({ now: iso('2027-01-20', '11:00') }) }).action, 'post');
});
test('three failed attempts hold until Post now is pressed again', () => {
  const entry = { status: 'failed', attempts: 3, at: iso('2027-01-08', '09:00') };
  assert.equal(run({ entry }).action, 'hold');
  assert.equal(run({ entry: { ...entry, used: iso('2027-01-08', '08:00') }, autopost: cfg({ now: iso('2027-01-08', '08:00') }) }).action, 'hold');
  assert.equal(run({ entry, autopost: cfg({ now: iso('2027-01-08', '09:30') }) }).action, 'post');
});
test('no barcode is held unless Post now', () => {
  const release = { ...R, upc: '' };
  assert.equal(run({ release, key: 'id:x' }).action, 'hold');
  const autopost = { ...on, releases: { 'id:x': { now: iso('2027-01-08', '09:00') } } };
  assert.equal(run({ release, key: 'id:x', autopost }).action, 'post');
});
test('caption uses the handle', () => {
  assert.equal(buildCaption(DEFAULTS.caption, R, { creaturethief: 'creaturethief' }), 'Song by @creaturethief, out now. Link in bio.');
});
test('over-long caption is held', () => assert.equal(run({ autopost: { ...on, caption: 'x'.repeat(2201) } }).action, 'hold'));
test('seed marks the back catalog once and leaves timed releases alone', () => {
  const list = [{ ...R, date: '2027-01-01' }, { ...R, date: '2027-01-08' }, { ...R, date: '2027-02-01' }, { ...R, date: '2027-01-02' }];
  const keys = ['upc:1', 'upc:2', 'upc:3', 'upc:4'];
  const state = seed(list, keys, { seededAt: null, posts: {} }, at('2027-01-08', '12:00'), { releases: { 'upc:4': { time: '18:00' } } });
  assert.deepEqual(Object.keys(state.posts).sort(), ['upc:1', 'upc:2']);
  assert.ok(state.seededAt);
  assert.equal(seed(list, ['upc:9', 'upc:9', 'upc:9', 'upc:9'], state, at('2027-03-01', '12:00')), state);
});
test('a release already posted under another id is held', () => {
  const posts = { 'id:m-1': { status: 'posted', sig: signature(R) } };
  assert.equal(hasTwin(posts, 'upc:123', { ...R, title: 'song!' }), true);
  assert.equal(hasTwin(posts, 'upc:123', { ...R, title: 'Other' }), false);
  assert.equal(hasTwin(posts, 'id:m-1', R), false);
  assert.ok(!signature(R).includes('Song'));
  assert.equal(run({ twin: true }).action, 'hold');
  assert.equal(run({ twin: true, autopost: cfg({ now: iso('2027-01-08', '09:00') }) }).action, 'post');
});
test('a back catalog release given a date and time is posted then', () => {
  const entry = { status: 'backlog', at: iso('2027-01-01', '10:00') };
  const autopost = cfg({ date: '2027-01-08', time: '10:00' });
  assert.equal(run({ entry, autopost, now: at('2027-01-08', '09:00') }).action, 'wait');
  assert.equal(run({ entry, autopost }).action, 'post');
});
test('each artist in a shared credit is tagged', () => {
  assert.deepEqual(artistNames('April Fridae, zayok & Someone'), ['April Fridae', 'zayok', 'Someone']);
  assert.equal(buildCaption('{artist}', { artist: 'April Fridae, zayok & Someone' }, { 'april fridae': 'aprilfridae', zayok: 'zayoklove' }), '@aprilfridae, @zayoklove & Someone');
});
test('a release post deleted from the calendar is never published', () => {
  assert.equal(run({ autopost: cfg({ removed: true }) }).action, 'ignore');
  assert.equal(run({ autopost: cfg({ removed: true, now: iso('2027-01-08', '09:00') }) }).action, 'ignore');
});
