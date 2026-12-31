import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeApi } from '../scripts/instagram/api.mjs';
import { syncFeed } from '../scripts/instagram-post.mjs';
import { unlock } from '../site/admin/ig-crypto.mjs';
import { entries } from '../site/admin/ig-calendar.mjs';

const NOW = Date.parse('2027-01-08T20:00:00Z'), HOUR = 36e5, FILE = 'data/ig-feed.enc.json';
const POST = { id: '1', caption: 'Secret words', image: 'https://cdn.example/1.jpg', url: 'https://instagram.com/p/a/', at: '2027-01-07T20:00:00.000Z' };

test('recent posts come back in one shape, videos with their still', async () => {
  const fetch = async (url) => new Response(JSON.stringify(url.includes('assigned') ? { data: [{ id: '9', username: 'x' }] } : url.includes('collaborative') ? { data: [] } : { data: [
    { id: '1', caption: 'Hi', media_type: 'IMAGE', media_url: 'https://cdn/1.jpg', permalink: 'https://ig/p/1', timestamp: '2027-01-07T20:00:00+0000' },
    { id: '2', media_type: 'VIDEO', media_url: 'https://cdn/2.mp4', thumbnail_url: 'https://cdn/2.jpg', permalink: 'https://ig/p/2', timestamp: '2027-01-06T20:00:00+0000' },
    { id: '3', media_type: 'VIDEO', thumbnail_url: 'https://cdn/3.jpg', permalink: 'https://ig/p/3', timestamp: '2027-01-05T20:00:00+0000' },   // music: no file
  ] }));
  assert.deepEqual(await makeApi({ token: 't', fetch }).recent(), [
    { id: '1', caption: 'Hi', image: 'https://cdn/1.jpg', url: 'https://ig/p/1', at: '2027-01-07T20:00:00.000Z' },
    { id: '2', caption: '', image: 'https://cdn/2.jpg', url: 'https://ig/p/2', at: '2027-01-06T20:00:00.000Z', reel: true, video: 'https://cdn/2.mp4' },
    { id: '3', caption: '', image: 'https://cdn/3.jpg', url: 'https://ig/p/3', at: '2027-01-05T20:00:00.000Z', reel: true },
  ]);
});

test('the feed is saved locked, and rewritten only when it changes or its links get old', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'igf-'));
  await fs.mkdir(path.join(root, 'data'));
  let posts = [POST];
  const saved = [], go = (now) => syncFeed({ root, now, password: 'pw', api: { recent: async () => posts }, publishFile: async (f) => saved.push(f) });
  await go(NOW);
  const text = await fs.readFile(path.join(root, FILE), 'utf8');
  assert.ok(!text.includes('Secret'));
  assert.deepEqual((await unlock(JSON.parse(text), 'pw')).posts, [POST]);
  posts = [{ ...POST, image: 'https://cdn.example/new-signature.jpg' }];
  await go(NOW + HOUR);
  assert.equal(saved.length, 1);
  await go(NOW + 25 * HOUR);
  assert.equal(saved.length, 2);
  posts = [];
  await go(NOW + 26 * HOUR);
  assert.deepEqual(saved, [FILE, FILE, FILE]);
});

test('without the admin password nothing is fetched or written', async () => {
  let asked = false;
  await syncFeed({ root: '/nonexistent', now: NOW, password: '', api: { recent: async () => { asked = true; return []; } }, publishFile: async () => {} });
  assert.equal(asked, false);
});

test('real posts show on their day, replacing the planner copy of the same post', () => {
  const row = { id: 'upc:1', key: 'upc:1', title: 'Song', artist: 'A', cover: 'c', live: true, group: 'posted', status: 'posted', reason: '', at: NOW };
  const list = entries({ releaseRows: [row], planner: { posts: {}, replaced: {} }, state: { posts: { 'upc:1': { status: 'posted', mediaId: '1' } } }, now: NOW, feed: [POST, { ...POST, id: '2', caption: '' }] });
  assert.deepEqual(list.map((e) => [e.id, e.source, e.status, e.date, e.draggable, e.title]), [
    ['ig:1', 'instagram', 'posted', '2027-01-07', false, 'Secret words'],
    ['ig:2', 'instagram', 'posted', '2027-01-07', false, 'Instagram post'],
  ]);
});

test('older pages are read too, and an album that opens on a video shows its still', async () => {
  const asked = [], item = (id, more) => ({ id, media_type: 'IMAGE', media_url: `https://cdn/${id}.jpg`, permalink: 'p', timestamp: '2027-01-07T20:00:00+0000', ...more });
  const next = 'https://graph.facebook.com/v27.0/9/media?after=x';
  const fetch = async (url) => {
    asked.push(url);
    const body = url.includes('assigned') ? { data: [{ id: '9', username: 'x' }] }
      : url.includes('collaborative') ? { data: [] }
      : url === next ? { data: [item('2')] }
      : { data: [item('1', { media_type: 'CAROUSEL_ALBUM', media_url: 'https://cdn/1.mp4', children: { data: [{ media_type: 'VIDEO', media_url: 'https://cdn/1.mp4', thumbnail_url: 'https://cdn/still.jpg' }] } })], paging: { next } };
    return new Response(JSON.stringify(body));
  };
  assert.deepEqual((await makeApi({ token: 't', fetch }).recent()).map((p) => p.image), ['https://cdn/still.jpg', 'https://cdn/2.jpg']);
  assert.equal(asked.filter((u) => !u.includes('/collaborators')).length, 4);
});

test('the key is never sent to another host', async () => {
  const asked = [];
  const fetch = async (url) => { asked.push(url); return new Response(JSON.stringify(url.includes('assigned') ? { data: [{ id: '9' }] } : { data: [], paging: { next: 'https://evil.example/more' } })); };
  await makeApi({ token: 't', fetch }).recent();
  assert.ok(!asked.some((u) => u.includes('evil')));
});

test('accepted collab posts are listed with your own, and their absence stops nothing', async () => {
  const item = (id, day) => ({ id, media_type: 'IMAGE', media_url: `https://cdn/${id}.jpg`, permalink: 'p', timestamp: `2027-01-0${day}T20:00:00+0000` });
  let refused = false;
  const fetch = async (url) => {
    if (url.includes('collaborative_media') && refused) return new Response(JSON.stringify({ error: { message: 'no' } }), { status: 400 });
    return new Response(JSON.stringify(url.includes('assigned') ? { data: [{ id: '9' }] }
      : url.includes('collaborative_media') ? { data: [item('collab', 6)] } : { data: [item('mine', 7), item('older', 5)] }));
  };
  const api = makeApi({ token: 't', fetch });
  assert.deepEqual((await api.recent()).map((p) => p.id), ['mine', 'collab', 'older']);
  refused = true;
  assert.deepEqual((await api.recent()).map((p) => p.id), ['mine', 'older']);
});

test('collab posts carry everyone’s name, the owner first, and each post is asked about once', async () => {
  const item = (id, day, username) => ({ id, username, media_type: 'IMAGE', media_url: `https://cdn/${id}.jpg`, permalink: 'p', timestamp: `2027-01-0${day}T20:00:00+0000` });
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    const body = url.includes('assigned') ? { data: [{ id: '9', username: 'label' }] }
      : url.includes('/collaborators') ? { data: url.includes('/mine/') ? [{ username: 'friend', invite_status: 'Accepted' }, { username: 'maybe', invite_status: 'Pending' }] : [] }
      : url.includes('collaborative_media') ? { data: [item('theirs', 6, 'artist')] } : { data: [item('mine', 7, 'label'), item('solo', 5, 'label')] };
    return new Response(JSON.stringify(body));
  };
  const posts = await makeApi({ token: 't', fetch }).recent();
  assert.deepEqual(posts.map((p) => p.names), [['label', 'friend'], ['artist', 'label'], undefined]);
  asked.length = 0;
  const again = await makeApi({ token: 't', fetch }).recent({ known: new Map(posts.map((p) => [p.id, p])) });
  assert.deepEqual(again, posts);
  assert.ok(!asked.some((u) => u.includes('/collaborators')));
});

test('an automatic post whose time has passed leaves the calendar, posted or not; later ones stay', () => {
  const row = (id, at, more) => ({ id, key: id, title: id, artist: 'A', cover: 'c', live: true, group: 'queue', status: '', reason: '', at, ...more });
  const rows = [row('posted', NOW - HOUR, { group: 'posted' }), row('missed', NOW - HOUR), row('later', NOW + HOUR), row('ask', NOW - HOUR, { group: 'attention', reason: 'Check Instagram before trying again.' })];
  const list = entries({ releaseRows: rows, planner: { posts: {}, replaced: {} }, state: { posts: {} }, now: NOW, feed: [POST], enabled: false });
  assert.deepEqual(list.filter((e) => e.source === 'release').map((e) => e.id).sort(), ['ask', 'later']);
});

test('a post already asked to go out says so until the job has done it', () => {
  const at = '2027-01-08T19:59:00.000Z', post = (more) => ({ date: '2027-01-08', time: '10:00', caption: 'c', image: 'x', ...more });
  const row = { id: 'upc:1', key: 'upc:1', title: 't', artist: 'A', cover: 'c', live: true, group: 'queue', status: '', reason: '', at: NOW + HOUR };
  const list = (state, asked = true) => Object.fromEntries(entries({ releaseRows: [row], planner: { posts: { 'own:1': post(asked ? { now: at } : {}) }, replaced: {} }, state: { posts: state }, now: NOW, removed: asked ? { 'upc:1': { now: at } } : {} }).map((e) => [e.id, Boolean(e.asked)]));
  assert.deepEqual(list({}), { 'own:1': true, 'upc:1': true });
  assert.deepEqual(list({}, false), { 'own:1': false, 'upc:1': false });
  assert.equal(list({ 'own:1': { status: 'failed', used: at } })['own:1'], false);
});
