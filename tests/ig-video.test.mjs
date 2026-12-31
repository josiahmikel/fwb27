import test from 'node:test';
import assert from 'node:assert/strict';
import { collaborators, mentions, instagramPlayer, driveId, driveDownload, fetchVideo } from '../site/admin/ig-video.mjs';
import { decideOwn, laToUtc } from '../site/admin/ig-rules.mjs';
import { makeApi } from '../scripts/instagram/api.mjs';

const ID = '1AbC_dEf-GhIjKlMnOpQrStUvWxYz012';

test('the file is found in the usual kinds of Drive link', () => {
  for (const link of [`https://drive.google.com/file/d/${ID}/view?usp=sharing`, `https://drive.google.com/open?id=${ID}`, `https://drive.google.com/uc?export=download&id=${ID}`]) assert.equal(driveId(link), ID);
  for (const link of ['', 'https://drive.google.com/drive/folders/' + ID, `https://evil.example/file/d/${ID}/view`, 'not a link']) assert.equal(driveId(link), '');
});

test('downloading refuses a web page, a failure and a file that is too big', async () => {
  const reply = (body, headers, status = 200) => async () => new Response(body, { status, headers });
  assert.equal((await fetchVideo(ID, { fetch: reply('abc', { 'content-type': 'video/mp4' }) })).length, 3);
  await assert.rejects(fetchVideo(ID, { fetch: reply('<html>', { 'content-type': 'text/html' }) }), /Anyone with the link/);
  await assert.rejects(fetchVideo(ID, { fetch: reply('no', {}, 404) }), /404/);
  await assert.rejects(fetchVideo(ID, { fetch: reply('abc', { 'content-type': 'video/mp4', 'content-length': String(400e6) }) }), /300 MB/);
  assert.ok(driveDownload(ID).includes(ID));
});

test('a video post needs no picture', () => {
  const post = { date: '2027-01-08', time: '10:00', caption: 'c', video: ID };
  assert.equal(decideOwn({ post, now: laToUtc('2027-01-08', '10:00') }).action, 'post');
});

test('a video is sent to Instagram as a Reel, and the key only to Instagram', async () => {
  const calls = [];
  let uri = 'https://rupload.facebook.com/ig-api-upload/v27.0/c1';
  const fetch = async (url, o = {}) => {
    calls.push({ url, o });
    if (url.includes('assigned')) return new Response(JSON.stringify({ data: [{ id: '9' }] }));
    if (url.includes('rupload')) return new Response(JSON.stringify({ success: true }));
    return new Response(JSON.stringify({ id: 'c1', uri }));
  };
  const api = makeApi({ token: 't', fetch });
  assert.equal(await api.createVideo(new Uint8Array([1, 2, 3]), 'hi'), 'c1');
  assert.deepEqual(JSON.parse(calls[1].o.body), { media_type: 'REELS', upload_type: 'resumable', caption: 'hi' });
  assert.deepEqual([calls[2].url, calls[2].o.headers.Authorization, calls[2].o.headers.offset, calls[2].o.headers.file_size], [uri, 'OAuth t', '0', '3']);
  uri = 'https://evil.example/u';
  await assert.rejects(api.createVideo(new Uint8Array([1]), 'x'));
  assert.ok(!calls.some((c) => c.url.includes('evil')));
});

test('a post on Instagram can be played in Instagram’s own player', () => {
  assert.equal(instagramPlayer('https://www.instagram.com/reel/Ab_1-x/'), 'https://www.instagram.com/reel/Ab_1-x/embed/');
  assert.equal(instagramPlayer('https://www.instagram.com/p/Ab1'), 'https://www.instagram.com/p/Ab1/embed/');
  for (const url of ['', 'https://evil.example/p/x/', 'https://www.instagram.com/someone/', 'javascript:alert(1)']) assert.equal(instagramPlayer(url), '');
});

test('the @ Instagram leaves out of a caption is put back before names it knows', () => {
  const known = ['aprilfridae', 'sylas.audio', 'friendswbears', 'plug'];
  assert.equal(mentions('shoutout aprilfridae sylas.audio friendswbears, fer it. plug.', known), 'shoutout @aprilfridae @sylas.audio @friendswbears, fer it. @plug.');
  for (const same of ['@aprilfridae', '#aprilfridae', 'friendswbears.com', 'aprilfridaes', 'a.fwb.bio/plug', 'x@plug.io']) assert.equal(mentions(same, known), same);
  assert.equal(mentions('hi', []), 'hi');
});

test('collaborator usernames are read from what is typed, and a bad one is named', () => {
  assert.deepEqual(collaborators(' @One, two.x  one '), ['One', 'two.x']);
  assert.deepEqual(collaborators(''), []);
  assert.throws(() => collaborators('not/a name'), /not\/a/);
  assert.throws(() => collaborators('a b c d'), /up to 3/);
});

test('a post is created with its collaborators invited, and without any says nothing of them', async () => {
  const bodies = [];
  const api = makeApi({ token: 't', fetch: async (url, o = {}) => { if (o.body) bodies.push(JSON.parse(o.body)); return new Response(JSON.stringify(url.includes('assigned') ? { data: [{ id: '9' }] } : { id: 'c' })); } });
  await api.createContainer('https://x/a.jpg', 'hi', ['one']);
  await api.createContainer('https://x/a.jpg', 'hi');
  assert.deepEqual(bodies, [{ image_url: 'https://x/a.jpg', caption: 'hi', collaborators: ['one'] }, { image_url: 'https://x/a.jpg', caption: 'hi' }]);
});

test('a carousel is made of its pictures, each with its own tags, and the words go on the whole', async () => {
  const bodies = [];
  const api = makeApi({ token: 't', sleep: async () => {}, fetch: async (url, o = {}) => {
    if (o.body) bodies.push(JSON.parse(o.body));
    return new Response(JSON.stringify(url.includes('assigned') ? { data: [{ id: '9' }] } : { id: 'c' + bodies.length, status_code: 'FINISHED' }));
  } });
  const tags = [{ username: 'one', x: .5, y: .25 }];
  assert.equal(await api.createCarousel([{ url: 'https://x/a.jpg', tags }, { url: 'https://x/b.jpg' }], 'hi', ['two']), 'c3');
  assert.deepEqual(bodies, [
    { image_url: 'https://x/a.jpg', is_carousel_item: true, user_tags: tags },
    { image_url: 'https://x/b.jpg', is_carousel_item: true },
    { media_type: 'CAROUSEL', children: 'c1,c2', caption: 'hi', collaborators: ['two'] },
  ]);
  bodies.length = 0;
  await api.createContainer('https://x/a.jpg', 'hi', undefined, tags);
  assert.deepEqual(bodies, [{ image_url: 'https://x/a.jpg', caption: 'hi', user_tags: tags }]);
});
