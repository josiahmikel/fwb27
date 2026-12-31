import test from 'node:test';
import assert from 'node:assert/strict';
import { monthGrid, shiftMonth, entries, moveEntry } from '../site/admin/ig-calendar.mjs';
import { laToUtc } from '../site/admin/ig-rules.mjs';

const NOW = laToUtc('2027-01-08', '09:00');
const row = (more) => ({ id: 'upc:1', key: 'upc:1', title: 'T', artist: 'a', cover: 'c.jpg', group: 'queue', status: '', at: laToUtc('2027-01-15', '10:00'), reason: '', live: false, ...more });
const make = (o = {}) => entries({ releaseRows: [], planner: { posts: {}, replaced: {} }, state: { posts: {} }, now: NOW, ...o });

test('weeks start on Monday and cover the month', () => {
  const g = monthGrid('2027-01');
  assert.equal(g[0][0].date, '2026-12-28');
  assert.equal(g[0][0].inMonth, false);
  assert.equal(g.flat().filter((d) => d.inMonth).length, 31);
  assert.ok(g.every((w) => w.length === 7));
  assert.equal(new Set(monthGrid('2027-03').flat().map((d) => d.date)).size, monthGrid('2027-03').flat().length);   // clocks change
});
test('moving between months rolls the year', () => {
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
});
test('release posts are auto, own and replaced ones are yours', () => {
  const list = make({
    releaseRows: [row(), row({ id: 'upc:2', key: 'upc:2' })],
    planner: { posts: { 'own:a': { date: '2027-01-12', time: '18:30', caption: 'Show', image: 'data/planner/x.json' } }, replaced: { 'upc:2': { caption: 'Mine' } } },
  });
  assert.deepEqual(list.map((e) => [e.id, e.kind, e.date, e.time, e.status]), [
    ['own:a', 'yours', '2027-01-12', '18:30', 'scheduled'],
    ['upc:1', 'auto', '2027-01-15', '10:00', 'scheduled'],
    ['upc:2', 'yours', '2027-01-15', '10:00', 'scheduled'],
  ]);
});
test('posted, skipped and held entries say so', () => {
  const list = make({
    releaseRows: [row({ group: 'posted', status: 'posted' }), row({ id: 'upc:2', key: 'upc:2', status: 'skip' })],
    planner: { posts: { 'own:a': { date: '2026-12-01', time: '10:00', caption: 'Old', image: 'i' } }, replaced: {} },
  });
  assert.deepEqual(list.map((e) => e.status), ['attention', 'posted', 'skipped']);
});
test('a day move goes to the right store, and posted entries do not move', () => {
  const [mine, auto] = make({ releaseRows: [row()], planner: { posts: { 'own:a': { date: '2027-01-12', time: '18:30', caption: '', image: 'i' } }, replaced: {} } });
  assert.deepEqual(moveEntry(auto, '2027-01-20', NOW), { target: 'autopost', key: 'upc:1', patch: { date: '2027-01-20', time: '10:00', now: null, skip: null, resolve: null }, past: false });
  assert.deepEqual(moveEntry(mine, '2027-01-01', NOW), { target: 'planner', key: 'own:a', patch: { date: '2027-01-01', now: null, skip: null, resolve: null }, past: true });
  assert.equal(moveEntry(make({ releaseRows: [row({ group: 'posted' })] })[0], '2027-01-20', NOW), null);
});
test('a post being published is not shown as a problem', () => {
  const [e] = make({ planner: { posts: { 'own:a': { date: '2027-01-08', time: '09:00', caption: '', image: 'i' } }, replaced: {} }, state: { posts: { 'own:a': { status: 'posting', at: new Date(NOW - 60e3).toISOString() } } } });
  assert.equal(e.status, 'posting');
});
test('a deleted release post leaves the calendar, posted or not', () => {
  const list = entries({
    releaseRows: [row(), row({ id: 'upc:2', key: 'upc:2', group: 'posted', status: 'posted' }), row({ id: 'upc:3', key: 'upc:3' })],
    planner: { posts: {}, replaced: {} }, state: { posts: {} }, now: NOW, removed: { 'upc:1': { removed: true }, 'upc:2': { removed: true }, 'upc:3': { skip: true } },
  });
  assert.deepEqual(list.map((e) => e.id), ['upc:3']);
});
test('past auto posts that never went out are left off the calendar', () => {
  const old = (n, more) => row({ id: 'upc:' + n, key: 'upc:' + n, at: laToUtc('2026-12-01', '10:00'), ...more });
  const rows = [
    old(1, { group: 'others' }), old(2, { status: 'skip' }), old(3, {}), old(4, { group: 'attention', reason: 'More than 7 days past its time.' }),
    old(5, { group: 'attention', reason: 'Check Instagram: it may already have posted.' }), old(6, { group: 'posted', status: 'posted' }),
    old(7, { group: 'others' }), row({ id: 'upc:8', key: 'upc:8', group: 'others' }),
  ];
  const planner = { posts: { 'own:a': { date: '2026-12-01', time: '10:00', caption: 'Mine', image: 'i' } }, replaced: { 'upc:7': { caption: 'Mine' } } };
  const ids = (o) => make({ releaseRows: rows, planner, ...o }).map((e) => e.id).sort();
  assert.deepEqual(ids(), ['own:a', 'upc:5', 'upc:6', 'upc:7', 'upc:8']);
  // with auto-post on, anything still waiting or in trouble stays in sight
  assert.deepEqual(ids({ enabled: true }), ['own:a', 'upc:3', 'upc:4', 'upc:5', 'upc:6', 'upc:7', 'upc:8']);
});
