import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { lock, unlock, lockBytes, unlockBytes } from '../site/admin/ig-crypto.mjs';
import { savePlanner, savePicture, readPicture } from '../site/admin/instagram.mjs';

const PW = 'a long test password';
const conn = { repo: 'o/r', token: 't' };
const b64 = (s) => Buffer.from(s).toString('base64');

test('what is locked opens only with the password, and hides its contents', async () => {
  const f = await lock({ caption: 'secret show' }, PW, 1000);
  assert.ok(!JSON.stringify(f).includes('secret'));
  assert.deepEqual(await unlock(f, PW), { caption: 'secret show' });
  await assert.rejects(unlock(f, 'wrong'));
  assert.deepEqual([...await unlockBytes(await lockBytes(new Uint8Array([1, 2, 255]), PW, 1000), PW)], [1, 2, 255]);
});
test('opens the same format the site build writes', async () => {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), key = crypto.pbkdf2Sync(PW, salt, 1000, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', key, iv), data = Buffer.concat([c.update('{"a":1}'), c.final(), c.getAuthTag()]);
  const s = (b) => b.toString('base64');
  assert.deepEqual(await unlock({ v: 1, iter: 1000, salt: s(salt), iv: s(iv), data: s(data) }, PW), { a: 1 });
});
const repo = (file, putStatuses = []) => {
  const puts = [];
  const fetch = async (url, init = {}) => {
    if (init.method === 'PUT') {
      puts.push(JSON.parse(init.body));
      const status = putStatuses.shift() || 200;
      return { ok: status < 300, status, json: async () => ({}) };
    }
    const now = file();
    return now ? { ok: true, status: 200, json: async () => ({ sha: 's', content: b64(JSON.stringify(now)) }) } : { ok: false, status: 404, json: async () => ({}) };
  };
  return { puts, fetch };
};
const written = (put) => JSON.parse(Buffer.from(put.content, 'base64').toString());

test('saving keeps what another device saved in between, and lists only replaced keys in the open', async () => {
  let current = null;
  const other = await lock({ posts: { 'own:b': { caption: 'theirs' } }, replaced: {} }, PW);
  const r = repo(() => current, [409]);
  const original = r.fetch;
  r.fetch = async (u, i = {}) => { const res = await original(u, i); if (res.status === 409) current = other; return res; };
  const saved = await savePlanner((p) => { p.posts['own:a'] = { caption: 'mine' }; p.replaced['upc:1'] = { caption: 'new words' }; }, { conn, password: PW, fetch: r.fetch });
  assert.deepEqual(Object.keys(saved.posts).sort(), ['own:a', 'own:b']);
  const file = written(r.puts.at(-1));
  assert.deepEqual(file.replacedKeys, ['upc:1']);
  assert.ok(!JSON.stringify(file).includes('mine') && !r.puts.at(-1).message.includes('mine'));
});
test('a planner that will not open is never overwritten', async () => {
  const locked = await lock({ posts: {}, replaced: {} }, 'another password');
  const r = repo(() => locked);
  await assert.rejects(savePlanner(() => {}, { conn, password: PW, fetch: r.fetch }), /password/);
  assert.equal(r.puts.length, 0);
});
test('a picture is stored locked and reads back', async () => {
  let stored = null;
  const r = repo(() => stored);
  const path = await savePicture(new Uint8Array([9, 8, 7]), { conn, password: PW, fetch: r.fetch });
  assert.match(path, /^data\/planner\/[0-9a-f]+\.json$/);
  stored = written(r.puts[0]);
  assert.deepEqual([...await readPicture(path, { conn, password: PW, fetch: r.fetch })], [9, 8, 7]);
});
