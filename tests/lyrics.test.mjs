import test from 'node:test';
import assert from 'node:assert/strict';
import { lyricKey } from '../site/admin/lyrics.mjs';
import { fromCatalog, lyricsFor } from '../scripts/lyrics.mjs';
import { applyOverrides } from '../scripts/overrides.mjs';

const rel = (o = {}) => ({ id: '1', upc: '00123', title: 'EP', artist: 'zed', date: '2026-01-01', tracks: ['One', 'Two'], ...o });
const cat = [{ upc: '123', status: 'live', title: 'EP', participants: [{ name: 'zed' }], tracks: [{ title: 'one', lyrics: { content: ' line a\r\nline b\n\n\n\nline c ' } }, { title: 'Two', lyrics: { content: null } }] }];

test('track keys ignore case and spacing', () => assert.equal(lyricKey('  My   Song '), lyricKey('my song')));

test('Too Lost lyrics are matched to released tracks and tidied', () => {
  assert.deepEqual(fromCatalog([rel()], cat, '2026-02-01'), { 'upc:123': { one: 'line a\nline b\n\nline c' } });
});

test('nothing is taken for a release that is not out yet', () => {
  assert.deepEqual(fromCatalog([rel({ date: '2026-03-01' })], cat, '2026-02-01'), {});
});

test('a hand-typed lyric beats Too Lost, and an emptied one hides it', () => {
  const imported = { 'upc:123': { one: 'tl one', two: 'tl two' } };
  assert.deepEqual(lyricsFor(rel({ lyrics: { one: 'mine', two: '' } }), imported, '2026-02-01'), ['mine', '']);
  assert.deepEqual(lyricsFor(rel(), imported, '2026-02-01'), ['tl one', 'tl two']);
});

test('no lyrics are shown before release day', () => {
  assert.deepEqual(lyricsFor(rel({ date: '2026-03-01', lyrics: { one: 'mine' } }), {}, '2026-02-01'), ['', '']);
});

test('saved lyrics travel with the release through the hand edits', () => {
  const [r] = applyOverrides([rel()], { releases: { 'upc:123': { lyrics: { one: 'mine' } } } });
  assert.deepEqual(r.lyrics, { one: 'mine' });
});

