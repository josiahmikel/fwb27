#!/usr/bin/env node
// One-time login to the distributor (OAuth). Saves a token the updater can use.
//   node scripts/distributor-login.mjs                 -> opens the approval page
//   node scripts/distributor-login.mjs "<url you land on after approving>"   -> finishes the login
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.loadEnvFile(path.join(ROOT, '.env'));
const e = process.env;
const TOKEN_FILE = path.join(ROOT, 'data', 'distributor-token.json');
const arg = process.argv[2];

if (!arg) {
  const u = new URL(e.DIST_AUTHORIZE_URL);
  u.search = new URLSearchParams({ response_type: 'code', client_id: e.DIST_CLIENT_ID, redirect_uri: e.DIST_REDIRECT_URI, state: 'fwb', ...(e.DIST_SCOPE ? { scope: e.DIST_SCOPE } : {}) });
  console.log(u.href);
  if (process.platform === 'darwin') execFile('open', [u.href]);
} else {
  const code = new URL(arg.startsWith('http') ? arg : 'https://x/?code=' + arg).searchParams.get('code');
  if (!code) { console.error('No ?code= found in that URL.'); process.exit(1); }
  const res = await fetch(e.DIST_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: e.DIST_REDIRECT_URI, client_id: e.DIST_CLIENT_ID, client_secret: e.DIST_CLIENT_SECRET }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) { console.error('Login failed:', res.status, JSON.stringify(body).slice(0, 300)); process.exit(1); }
  await fs.mkdir(path.dirname(TOKEN_FILE), { recursive: true });
  await fs.writeFile(TOKEN_FILE, JSON.stringify({ ...body, saved: Date.now(), apiBase: e.DIST_API_BASE }, null, 2), { mode: 0o600 });
  console.log('Logged in. Token saved (expires in', body.expires_in, 'seconds; refresh token:', body.refresh_token ? 'yes' : 'no', ')');
}
