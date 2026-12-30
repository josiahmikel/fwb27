#!/usr/bin/env node
// Makes the picture Instagram gets for each release: the whole cover on a white 4:5 canvas, so the
// profile grid (which shows tall thumbnails) does not cut the sides off. Run by .github/workflows/update.yml.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadOverrides, applyOverrides } from './overrides.mjs';
import { framePath } from '../site/admin/ig-rules.mjs';

export const frameArgs = (input, output) => [input, '-auto-orient', '-resize', '1000x1000', '-background', 'white', '-alpha', 'remove',
  '-gravity', 'center', '-extent', '1080x1350', '-strip', '-quality', '92', output];

const fromWeb = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('download ' + r.status);
  return Buffer.from(await r.arrayBuffer());
};
const imageMagick = async (input, output) => { execFileSync('convert', frameArgs(input, output), { stdio: 'inherit' }); };
const exists = (file) => fs.access(file).then(() => true, () => false);

export async function makeFrames({ root, download = fromWeb, convert = imageMagick }) {
  const { releases } = JSON.parse(await fs.readFile(path.join(root, 'site/data/releases.json'), 'utf8'));
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-'));
  const result = { made: 0, failed: 0 };
  for (const { cover } of applyOverrides(releases, await loadOverrides(root))) {
    if (!cover) continue;
    const out = path.join(root, 'site', framePath(cover));
    if (await exists(out)) continue;
    try {
      const input = path.join(tmp, 'cover');
      await fs.writeFile(input, /^https?:/.test(cover) ? await download(cover) : await fs.readFile(path.join(root, 'site', cover.replace(/^\/+/, ''))));
      await fs.mkdir(path.dirname(out), { recursive: true });
      await convert(input, path.join(tmp, 'out.jpg'));
      await fs.copyFile(path.join(tmp, 'out.jpg'), out);
      result.made++;
    } catch (e) { result.failed++; console.log('Could not frame a cover: ' + e.message); }
  }
  await fs.rm(tmp, { recursive: true, force: true });
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { made, failed } = await makeFrames({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') });
  console.log(`Instagram pictures: ${made} made, ${failed} failed.`);
}
