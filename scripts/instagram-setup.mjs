#!/usr/bin/env node
// One-time setup, run on your own computer: node scripts/instagram-setup.mjs
// Asks for the Instagram access token (hidden), checks it, and saves it encrypted to data/instagram-token.enc.json.
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { seal } from './instagram/token.mjs';
import { makeApi } from './instagram/api.mjs';

if (!process.stdin.isTTY) { console.error('Run this in a terminal.'); process.exit(1); }
let muted = false;
const out = new Writable({ write(chunk, enc, cb) { if (!muted) process.stdout.write(chunk, enc); cb(); } });
const rl = readline.createInterface({ input: process.stdin, output: out, terminal: true });
const token = await new Promise((res) => { rl.question('Paste the Instagram access token (it will not show): ', res); muted = true; });
rl.close();
process.stdout.write('\n');
const { username } = await makeApi({ token: token.trim() }).account();   // fails here if Meta does not accept it
console.log('This key posts to @' + username + '.');
const key = crypto.randomBytes(32).toString('base64');
await fs.writeFile(new URL('../data/instagram-token.enc.json', import.meta.url), JSON.stringify(seal(token.trim(), key)) + '\n');
console.log(`Saved data/instagram-token.enc.json. Commit that file.

Now add this as a GitHub secret named IG_TOKEN_KEY (Settings > Secrets and variables > Actions).
It is shown only once:

${key}
`);
