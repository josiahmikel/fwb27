// The shape of an uploaded picture. Instagram feed posts run from 4:5 (tall) to 1.91:1 (wide).
const TALL = 4 / 5, WIDE = 1.91, ACROSS = 1080;
export const SHAPES = { original: 'Original', square: 'Square', tall: 'Tall 4:5', wide: 'Wide' };

// how big the result is, and which part of the source goes into it
export function cropPlan(w, h, shape = 'original') {
  // a number is the shape of another picture (a carousel is all one shape)
  const ratio = { square: 1, tall: TALL, wide: WIDE }[shape] || Math.min(WIDE, Math.max(TALL, typeof shape === 'number' ? shape : w / h));
  const width = ACROSS, height = shape === 'wide' || ratio === WIDE ? Math.ceil(ACROSS / WIDE) : Math.round(ACROSS / ratio);
  const sw = Math.min(w, h * (width / height)), sh = Math.min(h, w / (width / height));
  return { width, height, sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh };
}
