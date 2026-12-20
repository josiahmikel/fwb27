#!/usr/bin/env node
// Read-only the distributor catalog import for a local review page.
// Usage: node scripts/distributor-import.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch {}
const env = process.env;
const base = (env.DIST_API_BASE || '').replace(/\/+$/, '');
const tokenFile = path.join(ROOT, 'data', 'distributor-token.json');
const outputFile = path.join(ROOT, 'data', 'catalog-import.json');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!base) throw new Error('DIST_API_BASE is missing from .env.');
if (/sandbox/i.test(new URL(base).hostname) && env.DIST_ALLOW_SANDBOX !== 'true') {
  throw new Error('This project is configured for distributor sandbox. Set the production API/auth URLs and complete production OAuth before importing the live catalog.');
}
if (!env.DIST_CLIENT_ID || !env.DIST_CLIENT_SECRET) throw new Error('distributor production app credentials are missing from .env.');

let token;
try { token = JSON.parse(await fs.readFile(tokenFile, 'utf8')); } catch {}
if (!token?.access_token) throw new Error('No the distributor user token found. Run scripts/distributor-login.mjs after configuring production OAuth.');
if (token.apiBase !== base) throw new Error('The saved the distributor token belongs to a different environment. Reconnect through production OAuth first.');

async function refresh() {
  if (!token.refresh_token || !env.DIST_TOKEN_URL) throw new Error('the distributor token is expired. Reconnect through production OAuth first.');
  const response = await fetch(env.DIST_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: token.refresh_token, client_id: env.DIST_CLIENT_ID, client_secret: env.DIST_CLIENT_SECRET }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw new Error(`the distributor token refresh failed (HTTP ${response.status}). Reconnect through production OAuth.`);
  token = { ...token, ...body, saved: Date.now() };
  await fs.writeFile(tokenFile, JSON.stringify(token, null, 2) + '\n', { mode: 0o600 });
}

if (!token.saved || !token.expires_in || token.saved + token.expires_in * 1000 < Date.now() + 60_000) await refresh();

async function requestPage(page) {
  const url = new URL(`${base}/releases`);
  url.searchParams.set('page', String(page));
  url.searchParams.set('perPage', '100');
  let response;
  for (let attempt = 0; attempt < 4; attempt++) {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' } });
    if (response.status === 429 || response.status >= 500) { await pause(1500 * (attempt + 1)); continue; }
    break;
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`the distributor catalog request failed (HTTP ${response.status}). Check the production OAuth grant and read:releases/read:catalog scopes.`);
  return body;
}

const pages = [];
const releases = [];
let expectedPages = 1;
for (let page = 1; page <= expectedPages && page <= 500; page++) {
  const body = await requestPage(page);
  pages.push(body);
  const rows = Array.isArray(body?.data) ? body.data : body?.data?.releases || body?.releases || [];
  if (!Array.isArray(rows)) throw new Error('the distributor returned an unrecognized release list. The response has been left untouched; inspect the API schema before mapping it.');
  releases.push(...rows);
  expectedPages = Number(body?.totalPages || body?.meta?.totalPages || Math.ceil((body?.meta?.total || body?.totalItems || 0) / (body?.perPage || body?.meta?.perPage || 100)) || (rows.length >= 100 ? page + 1 : page));
  if (!body?.totalPages && !body?.meta?.totalPages && !body?.meta?.total && !body?.totalItems && rows.length < 100) expectedPages = page;
  if (page < expectedPages) await pause(1500);
}

const output = {
  importedAt: new Date().toISOString(),
  source: new URL(base).origin,
  endpoint: `${base}/releases`,
  releaseCount: releases.length,
  pagesFetched: pages.length,
  releases,
  rawPages: pages,
};
await fs.mkdir(path.dirname(outputFile), { recursive: true });
await fs.writeFile(outputFile, JSON.stringify(output, null, 2) + '\n');
console.log(`Imported ${releases.length} release records across ${pages.length} page(s) into data/catalog-import.json.`);
