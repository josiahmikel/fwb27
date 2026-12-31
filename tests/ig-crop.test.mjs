import test from 'node:test';
import assert from 'node:assert/strict';
import { cropPlan } from '../site/admin/ig-crop.mjs';

const out = (w, h, shape) => { const p = cropPlan(w, h, shape); return [p.width, p.height]; };

test('a picture keeps its own shape when Instagram accepts it', () => {
  assert.deepEqual(out(3000, 3000), [1080, 1080]);
  assert.deepEqual(out(1600, 1200), [1080, 810]);
  assert.deepEqual(out(1080, 1350), [1080, 1350]);
  assert.deepEqual(cropPlan(1600, 1200), { width: 1080, height: 810, sx: 0, sy: 0, sw: 1600, sh: 1200 });
});
test('too tall or too wide is trimmed from the middle to the nearest allowed shape', () => {
  assert.deepEqual(cropPlan(1080, 1920), { width: 1080, height: 1350, sx: 0, sy: 285, sw: 1080, sh: 1350 });
  const wide = cropPlan(4000, 1000);
  assert.ok(wide.width / wide.height <= 1.91 && wide.width / wide.height > 1.9);
  assert.equal(wide.sh, 1000);
  assert.equal(wide.sx, (4000 - wide.sw) / 2);
});
test('a chosen shape wins over the original', () => {
  assert.deepEqual(out(1600, 1200, 'square'), [1080, 1080]);
  assert.deepEqual(out(1600, 1200, 'tall'), [1080, 1350]);
  assert.deepEqual(out(1080, 1350, 'wide'), [1080, 566]);
});
test('every picture of a carousel can be cut to the first one’s shape', () => {
  assert.deepEqual(out(1000, 1000, 4 / 5), [1080, 1350]);
  assert.deepEqual(out(500, 2000, 1.5), [1080, 720]);
});
