import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { emojiFor } = new Function(fs.readFileSync(new URL('../site/404-emoji.js', import.meta.url), 'utf8') + 'return { emojiFor };')();

test('a word in the address that has an emoji shows it', () => {
  const cases = { '/butterfly': '🦋', '/Butterfly/': '🦋', '/butterflies': '🦋', '/pizza': '🍕', '/dogs': '🐕', '/bear': '🐻', '/heart': '❤️',
    '/ice-cream': '🍨', '/my%20butterfly': '🦋', '/releases/butterfly.html': '🦋', '/unicorn': '🦄', '/fire': '🔥' };
  for (const [path, emoji] of Object.entries(cases)) assert.equal(emojiFor(path), emoji, path);
});
test('anything else stays 404', () => {
  for (const path of ['/', '/no-such-page', '/asdfgh', '/constructor', '/__proto__', '/%E0%A4%A']) assert.equal(emojiFor(path), null, path);
});
