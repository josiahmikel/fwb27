// Builds the password-protected "upcoming releases" data for site/admin/.
// GitHub Pages is static, so there is no server to check a password. Instead the data is encrypted
// (PBKDF2-SHA256 600k rounds -> AES-256-GCM) with a key made from ADMIN_PASSWORD, and the admin page
// decrypts it in the browser. The password itself is never written to the repo (it lives in .env).
// Source: data/catalog-import.json (from scripts/distributor-import.mjs). "Upcoming" = delivered (live on the distributor) with a release date still ahead.
// Without that file or the password (e.g. in the GitHub Action) the existing encrypted file is left alone.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const ITER = 600000;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });   // YYYY-MM-DD

async function artwork(raw) {
  for (const url of [raw.compressedArtwork, raw.coverUrl]) {
    if (!url) continue;
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length <= 300_000) return `data:${res.headers.get('content-type') || 'image/jpeg'};base64,${buf.toString('base64')}`;
      // big original: shrink to 640px JPEG with macOS sips (this step runs on your computer, not in the GitHub Action)
      const tmp = path.join(os.tmpdir(), `fwb-art-${process.pid}`);
      try {
        await fs.writeFile(tmp + '.src', buf);
        execFileSync('sips', ['-Z', '640', '-s', 'format', 'jpeg', '-s', 'formatOptions', '72', tmp + '.src', '--out', tmp + '.jpg'], { stdio: 'ignore' });
        const small = await fs.readFile(tmp + '.jpg');
        if (small.length < 400_000) return `data:image/jpeg;base64,${small.toString('base64')}`;
      } catch {} finally { await fs.rm(tmp + '.src', { force: true }); await fs.rm(tmp + '.jpg', { force: true }); }
    } catch {}
  }
  return null;
}

export async function buildAdmin(root) {
  const password = process.env.ADMIN_PASSWORD;
  let tl;
  try { tl = JSON.parse(await fs.readFile(path.join(root, 'data', 'catalog-import.json'), 'utf8')); } catch {}
  if (!password || !tl?.releases) { console.log('Admin page: no ADMIN_PASSWORD or the distributor import here, keeping the existing encrypted data.'); return; }

  const upcoming = [];
  for (const r of tl.releases) {
    // only delivered releases: live on the distributor's side, with a release date still ahead (drafts, in review, needs documentation are left out)
    if (!/^live/i.test(r.status || '') || !((r.releaseDate || '') > today())) continue;
    upcoming.push({
      id: r.id, title: r.title || 'Untitled', version: r.version || r.remixTitle || '', type: r.type, status: r.status,
      releaseDate: r.releaseDate, originalReleaseDate: r.originalReleaseDate, applePreorderDate: r.applePreorder ? r.applePreorderDate : null,
      artists: (r.participants || []).map((p) => p.name).filter(Boolean),
      genre: [r.primaryGenre, r.secondaryGenre].filter(Boolean).join(' / '), language: r.language,
      label: r.label, upc: r.upc, catalogNumber: r.catalogNumber, cLine: r.cLine ? `${r.cYear || ''} ${r.cLine}`.trim() : '', pLine: r.pLine ? `${r.pYear || ''} ${r.pLine}`.trim() : '',
      tracks: (r.tracks || []).map((t) => ({ title: t.title, version: t.version || '', explicit: Boolean(t.lyrics?.explicit) })),
      platforms: (r.platforms || []).map((p) => (typeof p === 'string' ? p : p?.name || p?.platform || JSON.stringify(p))),
      territories: Array.isArray(r.territories) ? r.territories.length : 0,
      delivery: Object.entries(r.delivery || {}).filter(([k, v]) => v === true && !/HasAccount/.test(k)).map(([k]) => k),
      review: r.review ?? null, submittedAt: r.submittedAt, updatedAt: r.updatedAt, cover: await artwork(r),
    });
  }
  // dated in the future first (soonest first), then the rest, newest first
  const ahead = (r) => (r.releaseDate || '') >= today();
  // numbers only (no titles): lets the hourly GitHub run notice the moment a store has the release
  const pending = upcoming.filter((r) => r.upc).map((r) => `${r.upc} ${r.releaseDate || ''}`.trim());
  await fs.writeFile(path.join(root, 'data', 'pending-upcs.txt'), '# UPC and release date of releases delivered but not public yet (written by scripts/admin.mjs)\n' + pending.join('\n') + '\n');
  upcoming.sort((a, b) => ahead(b) - ahead(a) || (ahead(a) ? (a.releaseDate || '').localeCompare(b.releaseDate || '') : (b.releaseDate || '').localeCompare(a.releaseDate || '')));

  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, ITER, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify({ updated: new Date().toISOString(), importedAt: tl.importedAt, upcoming }), 'utf8'), cipher.final()]);
  const b64 = (b) => b.toString('base64');
  const out = { v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(Buffer.concat([enc, cipher.getAuthTag()])) };
  await fs.mkdir(path.join(root, 'site', 'admin'), { recursive: true });
  await fs.writeFile(path.join(root, 'site', 'admin', 'upcoming.json'), JSON.stringify(out));
  console.log(`Admin page: ${upcoming.length} upcoming release(s) encrypted.`);
}
