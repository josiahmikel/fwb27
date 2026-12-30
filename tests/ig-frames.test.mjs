import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { framePath } from '../site/admin/ig-rules.mjs';
import { makeFrames, frameArgs } from '../scripts/instagram-frames.mjs';

async function setup(releases, releaseEdits = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'igf-'));
  const put = async (p, v) => { await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true }); await fs.writeFile(path.join(root, p), typeof v === 'string' ? v : JSON.stringify(v)); };
  await put('config.json', { siteUrl: 'https://friendswithbears.com', artists: [] });
  await put('data/overrides.json', { releases: releaseEdits });
  await put('site/data/releases.json', { releases });
  const made = [];
  const convert = async (input, output) => { made.push(String(await fs.readFile(input))); await fs.writeFile(output, 'framed'); };
  const download = async (url) => { if (/bad/.test(url)) throw new Error('404'); return Buffer.from(url); };
  return { root, put, made, run: () => makeFrames({ root, download, convert }), has: (c) => fs.access(path.join(root, 'site', framePath(c))).then(() => true, () => false) };
}
const rel = (upc, cover) => ({ id: upc, upc, title: 'Secret Song', artist: 'Hidden Artist', date: '2027-01-08', cover });

test('the frame name says nothing about the release, and changes with the cover', () => {
  assert.match(framePath('https://x/secret-song.jpg'), /^ig\/[0-9a-f]+\.jpg$/);
  assert.notEqual(framePath('a.jpg'), framePath('b.jpg'));
  assert.equal(framePath('/covers/x.jpg'), framePath('covers/x.jpg'));
});
test('the whole cover fits inside the 3:4 profile crop of a 4:5 post', () => {
  const a = frameArgs('in', 'out');
  assert.equal(a[a.indexOf('-extent') + 1], '1080x1350');
  assert.equal(a[a.indexOf('-resize') + 1], '1000x1000');   // 1350 * 3/4 = 1012 wide is what the profile shows
});
test('makes each missing frame once, from a web or uploaded cover', async () => {
  const t = await setup([rel('111', 'https://img/a.jpg'), rel('222', 'x'), rel('333', '')], { 'upc:222': { cover: 'covers/u.jpg' } });
  await t.put('site/covers/u.jpg', 'uploaded');
  await t.run(); await t.run();
  assert.deepEqual(t.made.sort(), ['https://img/a.jpg', 'uploaded']);
  assert.ok(await t.has('https://img/a.jpg') && await t.has('covers/u.jpg'));
});
test('one bad cover does not stop the others', async () => {
  const t = await setup([rel('111', 'https://img/bad.jpg'), rel('222', 'https://img/ok.jpg')]);
  const r = await t.run();
  assert.equal(r.failed, 1);
  assert.ok(await t.has('https://img/ok.jpg'));
});
