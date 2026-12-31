import test from 'node:test';
import assert from 'node:assert/strict';
import { readLink } from '../site/admin/link-service.mjs';

test('a pasted link says which service it is', () => {
  const cases = {
    spotify: ['https://open.spotify.com/album/1', 'https://spotify.link/x'],
    apple: ['https://music.apple.com/us/album/x/1'],
    itunes: ['https://itunes.apple.com/us/album/1', 'https://music.apple.com/us/album/1?app=itunes'],
    amazon: ['https://music.amazon.com/albums/B0', 'https://www.amazon.co.uk/dp/B0', 'https://amzn.to/x'],
    youtubeMusic: ['https://music.youtube.com/playlist?list=1', 'https://youtu.be/abc', 'www.youtube.com/watch?v=1'],
    tidal: ['https://listen.tidal.com/album/1'], deezer: ['https://www.deezer.com/album/1'],
    bandcamp: ['https://creaturethief.bandcamp.com/album/pickup'], soundcloud: ['https://on.soundcloud.com/x'],
    audiomack: ['https://audiomack.com/a/b'], nina: ['https://www.ninaprotocol.com/releases/x'],
  };
  for (const [store, urls] of Object.entries(cases)) for (const url of urls) assert.deepEqual(readLink(url), { store }, url);
});
test('a link from somewhere else is named after its site', () => {
  assert.deepEqual(readLink('https://www.beatport.com/release/x'), { name: 'Beatport' });
  assert.deepEqual(readLink('https://shop.example.co.uk/x'), { name: 'Example' });
  assert.deepEqual(readLink('https://notspotify.com/x'), { name: 'Notspotify' });
});
test('half-typed text says nothing', () => {
  for (const text of ['', 'https://', 'open', 'hello there']) assert.equal(readLink(text), null, text);
  assert.equal(readLink('https://open'), null);
});
