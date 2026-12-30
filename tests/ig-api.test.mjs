import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { seal, open } from '../scripts/instagram/token.mjs';
import { makeApi } from '../scripts/instagram/api.mjs';

const key = () => crypto.randomBytes(32).toString('base64');
const fake = (...replies) => {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), ...init });
    const [status, body] = replies.shift() || [200, {}];
    return { ok: status < 300, status, json: async () => body };
  };
  return { calls, fetch };
};
const api = (f) => makeApi({ token: 'SECRET-TOKEN', fetch: f.fetch, sleep: async () => {} });

test('the stored key opens only with its password', () => {
  const k = key(), sealed = seal('abc-token', k);
  assert.equal(open(sealed, k), 'abc-token');
  assert.throws(() => open(sealed, key()));
  assert.ok(!JSON.stringify(sealed).includes('abc-token'));
});
test('a container carries the image and caption', async () => {
  const f = fake([200, { data: [{ id: '42', username: 'fwb' }] }], [200, { id: 'c1' }]);
  assert.equal(await api(f).createContainer('https://x/a.jpg', 'hello'), 'c1');
  assert.match(f.calls[1].url, /\/v27\.0\/42\/media$/);
  assert.deepEqual(JSON.parse(f.calls[1].body), { image_url: 'https://x/a.jpg', caption: 'hello' });
  assert.equal(f.calls[1].headers.Authorization, 'Bearer SECRET-TOKEN');
});
test('publish returns the media id', async () => {
  const f = fake([200, { data: [{ id: '42', username: 'fwb' }] }], [200, { id: 'm1' }]);
  assert.equal(await api(f).publish('c1'), 'm1');
  assert.match(f.calls[1].url, /\/42\/media_publish$/);
  assert.deepEqual(JSON.parse(f.calls[1].body), { creation_id: 'c1' });
});
test('waits for processing, and fails on ERROR', async () => {
  const ok = fake([200, { status_code: 'IN_PROGRESS' }], [200, { status_code: 'FINISHED' }]);
  await api(ok).waitReady('c1');
  assert.equal(ok.calls.length, 2);
  await assert.rejects(api(fake([200, { status_code: 'ERROR' }])).waitReady('c1'), /ERROR/);
});
test('finds the account through graph.facebook.com', async () => {
  const f = fake([200, { data: [{ id: '42', username: 'fwb' }] }]);
  assert.deepEqual(await api(f).account(), { id: '42', username: 'fwb' });
  assert.equal(f.calls[0].url, 'https://graph.facebook.com/v27.0/me/assigned_instagram_accounts?fields=id,username');
});
test('refuses to guess when the key reaches no account or several', async () => {
  await assert.rejects(api(fake([200, { data: [] }])).userId(), /no Instagram account/);
  await assert.rejects(api(fake([200, { data: [{ id: '1', username: 'a' }, { id: '2', username: 'b' }] }])).userId(), /more than one.*a, b/);
});
test('errors show Meta’s message without the key', async () => {
  const f = fake([400, { error: { message: 'Bad token SECRET-TOKEN' } }]);
  await assert.rejects(api(f).userId(), (e) => /Bad token/.test(e.message) && !e.message.includes('SECRET-TOKEN'));
});
