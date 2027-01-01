// Two versions of the same page, stacked: a small 3D cover ring, and a grid of every release.
//  - Drag (or swipe, or scroll) up from the ring and the page stretches like it is being pulled, blurs, and slides into the grid.
//  - From the top of the grid, drag down to pull back into the ring.
//  - Drag sideways on the ring to turn it. Arrow keys turn it too.
// The ring is small and fixed; as it turns, covers are swapped in behind it, so every release comes round.
const deck = document.getElementById('deck');
const vC = deck.querySelector('.view-carousel');
const vG = deck.querySelector('.view-grid');
const stage = vC.querySelector('.stage');
const ring = vC.querySelector('.ring');
const info = vC.querySelector('.info');
document.querySelector('.grid-year').textContent = new Date().getFullYear();

const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isDark = () => document.documentElement.classList.contains('dark');   // dark mode: press I; the page always starts in light mode
// Accent colours are picked to read on white. On the dark theme they are lightened so they read on black.
const raStore = (el, rgb) => { el._raw = rgb; el.style.setProperty('--release-accent', `rgb(${tone(rgb).join(', ')})`); };
const tone = (rgb) => (isDark() ? rgb.map((v) => Math.round(v + (255 - v) * 0.55)) : rgb);
const mod = (a, b) => ((a % b) + b) % b;
function bindAprilSpin(item) {
  const img = item.querySelector('img');
  let rotation = 0, animation = null;
  const start = () => {
    if (RM || item.dataset.artist !== 'April Fridae' || animation) return;
    animation = img.animate(
      [{ transform: `rotate(${rotation}deg)` }, { transform: `rotate(${rotation + 360}deg)` }],
      { duration: 10000, iterations: Infinity, easing: 'linear' },
    );
  };
  const stop = (keepRotation = true) => {
    const wasAnimating = Boolean(animation);
    if (animation) {
      if (keepRotation) rotation = (rotation + (Number(animation.currentTime) || 0) / 10000 * 360) % 360;
      animation.cancel(); animation = null;
    }
    if (keepRotation && (wasAnimating || rotation || img.style.transform)) img.style.transform = `rotate(${rotation}deg)`;
    else if (!keepRotation) { rotation = 0; img.style.removeProperty('transform'); }
  };
  item.addEventListener('pointerenter', start);
  item.addEventListener('pointerleave', () => stop(true));
  return { start, reset: () => stop(false) };
}
vG.querySelectorAll('.grid li').forEach(bindAprilSpin);
const TYPES = { album: 'Album', ep: 'EP', single: 'Single', compile: 'Compilation' };
const INSTAGRAM_HANDLES = {
  'creaturethief': 'creaturethief',
  'april fridae': 'aprilfridae',
  'zaiyo': 'zaibbruhh',
  'zayok': 'zayoklove',
  'pestworldwide': 'pestworlwide',
  'stargirl mare': 'stargirl.mare1',
  'stargirl ✰ mare': 'stargirl.mare1',
  'plugp': 'p.avl_',
};
const fmt = (d) => { const t = new Date(d + 'T12:00:00'); return isNaN(t) ? d : t.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); };

// ================= the ring =================
const data = JSON.parse(document.getElementById('releases-data').textContent);
const usedSlugs = new Set();
const makeSlug = (s) => {
  const base = String(s || 'release').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'release';
  let slug = base, n = 2;
  while (usedSlugs.has(slug)) slug = `${base}-${n++}`;
  usedSlugs.add(slug);
  return slug;
};
const releases = data.map((d) => ({
  href: d.links[0] && d.links[0].url, src: d.cover, alt: [d.artist, d.title].filter(Boolean).join(' \u2014 '),
  title: d.title || '', artist: d.artist || '', date: d.date || '', type: d.type || '',
  slug: makeSlug(d.title),
}));
const N = releases.length;
if (!N) throw new Error('no releases');
releases.forEach((r) => { const i = new Image(); i.src = r.src; }); // warm the cache so swaps never flash

const SETTINGS = (() => { try { return JSON.parse(document.getElementById('site-settings').textContent); } catch { return {}; } })();
Object.assign(INSTAGRAM_HANDLES, SETTINGS.instagram || {});
if (Number(SETTINGS.gridCols) > 0) { const g = document.querySelector('.grid'); g.dataset.cols = SETTINGS.gridCols; g.style.setProperty('--cols', SETTINGS.gridCols); }
const K = Math.min(16, Math.max(6, Number(SETTINGS.slots) || 10));               // slots in the ring (editable in the admin page)
const step = 360 / K;
const slots = Array.from({ length: K }, (_, j) => {
  const li = document.createElement('li');
  li.innerHTML = '<a target="_blank" rel="noopener"><span class="ring-reflection"><span class="ring-crop"><img draggable="false" decoding="async"></span></span></a>';
  return { li, a: li.firstChild, img: li.querySelector('img'), m: null, j, rel: 0 };
});
ring.replaceChildren(...slots.map((s) => s.li));
ring.classList.add('ready');

let angle = 0, velocity = 0, rotating = false, idleAt = 0, target = null;
const AUTO = -(Number.isFinite(Number(SETTINGS.spin)) ? Number(SETTINGS.spin) : 0.025); // degrees per frame (editable in the admin page)
const frontM = () => Math.round(-angle / step);
const goTo = (m) => { target = -m * step; };

let size, radius, H = innerHeight;
function layout() {
  H = innerHeight;
  size = Math.min(innerWidth * 0.15, innerHeight * 0.27, 230);
  if (innerWidth < 700) size = Math.min(innerWidth * 0.5, innerHeight * 0.36);
  size *= Math.min(1.3, Math.max(0.7, Number(SETTINGS.coverScale) || 1));   // cover size (admin page)
  // Spacing = cover width plus a gap: 1.4 x on a desktop window, tightening to 1.15 x on a phone-sized one.
  const gap = 1.15 + 0.25 * Math.min(1, Math.max(0, (innerWidth - 500) / 600));
  radius = Math.round((size * gap * 1.08) / 2 / Math.tan(Math.PI / K));   // x1.08: the stronger perspective pulls the sides in a little, this keeps the ring about the same width as before
  document.body.style.setProperty('--size', size + 'px');
  // The covers and the text under them are one block; lift it so the whole block sits near the vertical middle of the screen.
  document.body.style.setProperty('--shift', Math.round(0.3 * size + 10) + 'px');
  slots.forEach((s) => { s.li.style.transform = `rotateY(${s.j * step}deg) translateZ(${radius}px) scale(var(--sx, 1), var(--sy, 1))`; });
  paint();
}

let shownM = null, fade;
function showInfo(s) {
  if (!s || s.m === shownM) return;
  shownM = s.m;
  const r = releases[mod(s.m, N)];
  const releaseM = s.m;
  info.style.removeProperty('--release-accent');
  coverColour(r.src).then((rgb) => {
    if (rgb && shownM === releaseM) raStore(info, rgb);
  });
  info.classList.add('swap');
  clearTimeout(fade);
  fade = setTimeout(() => {
    info.querySelector('.i-title').textContent = r.title;
    info.querySelector('.i-artist').textContent = r.artist;
    info.setAttribute('aria-label', `Open ${r.title} by ${r.artist}`);
    info.classList.remove('swap');
  }, 140);
}
function assign() {
  const pr = frontM();
  for (const s of slots) {
    let rel = mod(s.j - pr, K);
    if (rel > K / 2) rel -= K;                 // -4 .. +5; ±5 is straight behind, where swaps can't be seen
    s.rel = rel;
    const m = pr + rel;
    if (s.m !== m) {
      const r = releases[mod(m, N)];
      s.m = m;
      s.li.dataset.artist = r.artist;
      s.img.src = r.src; s.img.alt = r.alt;
      s.a.href = r.href;
    }
  }
  showInfo(slots.find((s) => s.rel === 0));    // the text belongs to the cover at the centre
}

// ================= switching between the two versions =================
let pd = null, gd = null, gt = null;   // the drag in progress on the ring (pd), on the grid with a mouse (gd), on the grid with a finger (gt)
let mode = 'c';       // which version is showing: 'c' = ring, 'g' = grid
let s = 0;            // how far (px) the page has been pulled toward the other version; 0 = at rest
let anim = null;      // the running release animation, if any
const smooth = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
const easeOut = (k) => 1 - Math.pow(1 - k, 4);
const easeBack = (k) => { const c = 1.5; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); }; // overshoots a touch, like a spring

// Finger distance -> page distance. The page stretches like rubber: it starts at 40% of the finger and gets heavier and heavier
// until it hits its stretch limit (22% of the screen height). Only a pull that gets (almost) all the way there switches versions.
const SMAX = () => 0.22 * H;
const resist = (p) => (p <= 0 ? 0 : SMAX() * (1 - Math.exp((-p * 0.4) / SMAX())));
const threshold = () => 0.7 * SMAX();     // = a finger pull of about two thirds of the screen height

// How stretched the page looks, 0..1: grows as you pull toward the stretch limit, then relaxes as the switch finishes landing.
const stretchOf = (sp) => (sp <= SMAX() ? sp / SMAX() : 1 - smooth(SMAX(), H, sp));
const STRETCH_Y = 0.2;    // the page you are pulling gets up to 20% taller ...
const PINCH_X = 0.045;    // ... and up to 4.5% narrower, like something being stretched
// The stretch is applied to every cover card itself (scale in the card's own plane, after it is placed in 3D), so each card keeps its
// perspective: the end that is further away still looks shorter than the end that is nearer. It never touches a flat ancestor of the covers.
function setRing() { ring.style.transform = `translateZ(${-radius}px) rotateY(${angle}deg)`; }
function setStretch(sx, sy) { ring.style.setProperty('--sx', sx.toFixed(4)); ring.style.setProperty('--sy', sy.toFixed(4)); vC.style.setProperty('--ystretch', sy.toFixed(4)); }

function paint() {
  const out = mode === 'c' ? vC : vG, inn = mode === 'c' ? vG : vC;
  const sp = Math.max(0, s);
  const st = RM ? 0 : stretchOf(sp);
  const sy = 1 + STRETCH_Y * st, sx = 1 - PINCH_X * st;
  const syIn = 1 + STRETCH_Y * 0.75 * st, sxIn = 1 - PINCH_X * 0.75 * st;
  // Only ever translate the carousel layer (a plain move). Its stretch goes on the ring (3D) and the text; the grid has no 3D, so it can scale as a whole.
  if (mode === 'c') {
    setStretch(sx, sy);
    vG.style.transformOrigin = '50% 0%';
    vC.style.transform = s === 0 ? 'none' : `translate3d(0, ${-s}px, 0)`;
    vG.style.transform = `translate3d(0, ${H - s}px, 0) scale(${sxIn}, ${syIn})`;
  } else {
    setStretch(sxIn, syIn);
    vG.style.transformOrigin = '50% 0%';
    vG.style.transform = `translate3d(0, ${s}px, 0) scale(${sx}, ${sy})`;
    vC.style.transform = `translate3d(0, ${-H + s}px, 0)`;
  }
  // The page you are leaving blurs and fades as you pull; the one arriving starts blurred and sharpens as it lands.
  const bOut = RM ? 0 : 8 * smooth(0, 0.25 * H, sp);
  const bIn = RM ? 0 : 8 * (1 - smooth(0.2 * H, H, sp));
  const outOpacity = String(1 - 0.4 * smooth(0, 0.8 * H, sp));
  const outFilter = bOut > 0.05 ? `blur(${bOut.toFixed(2)}px)` : 'none';
  const inFilter = sp > 0 && bIn > 0.05 ? `blur(${bIn.toFixed(2)}px)` : 'none';
  // Never apply group effects to the carousel layer: filter/opacity flatten its 3D descendants.
  // Apply the visual effects to each card plane instead, preserving the ring's perspective.
  vC.style.setProperty('--carousel-blur', mode === 'c' ? outFilter : inFilter);
  vC.style.setProperty('--carousel-alpha', mode === 'c' ? outOpacity : '1');
  if (mode === 'c') {
    vG.style.filter = inFilter;
    vG.style.opacity = '1';
  } else {
    vG.style.filter = outFilter;
    vG.style.opacity = outOpacity;
  }
  const resting = sp < 0.5;
  inn.style.visibility = resting ? 'hidden' : 'visible';
  inn.inert = resting; out.inert = false;
  out.style.visibility = 'visible';
}

function stopAnim() { if (anim) { cancelAnimationFrame(anim); anim = null; } }
let busy = false;     // a release animation is running; ignore new pulls until it lands
function animateTo(to, ms, ease, done) {
  stopAnim();
  busy = true;
  const from = s, t0 = performance.now();
  const frame = (t) => {
    const k = ms <= 0 ? 1 : Math.min(1, (t - t0) / ms);
    s = from + (to - from) * ease(k);
    paint();
    if (k < 1) anim = requestAnimationFrame(frame); else { anim = null; busy = false; done && done(); }
  };
  anim = requestAnimationFrame(frame);
}
let gridOnly = false;   // the admin page shows just the grid
window.__showGrid = () => { gridOnly = true; stopAnim(); busy = false; mode = 'g'; s = 0; paint(); vG.scrollTop = 0; };
function commit() {       // slide the rest of the way into the other version
  if (busy || (gridOnly && mode === 'g')) return;
  // The drag that got us here is finished: anything the finger does from now on must not pull again.
  pd = null; gd = null; gt = null; stage.classList.remove('dragging');
  const next = mode === 'c' ? 'g' : 'c';
  animateTo(H, RM ? 0 : 620, easeOut, () => {
    mode = next; s = 0;
    if (mode === 'g') vG.scrollTop = 0;
    paint();
  });
}
function cancel() { if (!busy && s !== 0) animateTo(0, RM ? 0 : 520, easeBack); }
function beginPull() { if (mode === 'c' && s === 0) vG.scrollTop = 0; }
function pullTo(p) {      // p = how far the finger has moved toward the other version (negative = wrong way: only stretches a little)
  if (busy || (gridOnly && mode === 'g')) return;
  beginPull();
  s = p >= 0
    ? (innerWidth <= 700 ? Math.min(p, SMAX()) : resist(p))
    : -Math.min(22, -p * 0.12);
  paint();
  if (s >= threshold()) commit();           // pulled all the way: it gives way and carries on by itself, no need to let go
}
function pullEnd() {      // let go before the end: snap straight back (a fast flick doesn't count either)
  if (busy) return;
  cancel();
}

// A small helper: finger speed over the last ~100 ms
function velocityTracker() {
  const pts = [];
  return {
    add(t, y) { pts.push([t, y]); while (pts.length > 2 && t - pts[0][0] > 100) pts.shift(); },
    get() { if (pts.length < 2) return 0; const a = pts[0], b = pts[pts.length - 1]; return b[0] === a[0] ? 0 : (b[1] - a[1]) / (b[0] - a[0]); },
    reset() { pts.length = 0; },
  };
}

// ----- pointer drags on the ring: sideways turns it, upward pulls into the grid -----
const vt = velocityTracker();
stage.addEventListener('pointerdown', (e) => {
  if (mode !== 'c' || busy) return;
  pd = { x0: e.clientX, y0: e.clientY, lastX: e.clientX, axis: null };
  vt.reset(); vt.add(e.timeStamp, e.clientY);
  stage.setPointerCapture(e.pointerId);
});
stage.addEventListener('pointermove', (e) => {
  if (!pd) return;
  const tx = e.clientX - pd.x0, ty = e.clientY - pd.y0;
  if (!pd.axis && Math.hypot(tx, ty) > 8) {
    pd.axis = Math.abs(ty) > Math.abs(tx) * 1.2 ? 'pull' : 'rotate';
    if (pd.axis === 'rotate') { rotating = true; velocity = 0; target = null; pd.lastX = e.clientX; stage.classList.add('dragging'); }
    else stage.classList.add('dragging');
  }
  if (pd.axis === 'rotate') {
    const dx = e.clientX - pd.lastX; pd.lastX = e.clientX;
    const d = dx * 0.18; angle += d; velocity = d;
  } else if (pd.axis === 'pull') {
    vt.add(e.timeStamp, e.clientY);
    pullTo(-ty);
  }
});
function endPointer(e, cancelled) {
  if (!pd) return;
  const p = pd; pd = null;
  stage.classList.remove('dragging');
  if (p.axis === 'pull') { cancelled ? cancel() : pullEnd(); return; }
  if (p.axis === 'rotate') {
    rotating = false; idleAt = performance.now();
    if (Math.abs(velocity) < 0.5) goTo(frontM());
    return;
  }
  if (cancelled) return;
  // A click on any cover opens its highlight view.
  const hit = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest('.ring li')).find(Boolean);
  const sl = hit && slots.find((x) => x.li === hit);
  if (sl) openHL(mod(sl.m, N));
}
stage.addEventListener('pointerup', (e) => endPointer(e, false));
stage.addEventListener('pointercancel', (e) => endPointer(e, true));
ring.addEventListener('click', (e) => e.preventDefault());
info.addEventListener('click', (e) => {
  e.stopPropagation();
  if (shownM !== null) openHL(mod(shownM, N));
});
info.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault(); e.stopPropagation();
  if (shownM !== null) openHL(mod(shownM, N));
});

// ----- pulling back from the grid: a downward pull takes over once the grid reaches its top -----
vG.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || mode !== 'g' || busy) return;
  gd = { x0: e.clientX, y0: e.clientY, active: false, atTop: vG.scrollTop <= 0 };
  vt.reset(); vt.add(e.timeStamp, e.clientY);
});
vG.addEventListener('pointermove', (e) => {
  if (!gd) return;
  if (!gd.atTop && vG.scrollTop <= 0) {
    gd.atTop = true; gd.x0 = e.clientX; gd.y0 = e.clientY;
    vt.reset(); vt.add(e.timeStamp, e.clientY);
    return;
  }
  const tx = e.clientX - gd.x0, ty = e.clientY - gd.y0;
  if (!gd.active && ty > 8 && ty > Math.abs(tx) * 1.2 && vG.scrollTop <= 0) { gd.active = true; vG.setPointerCapture(e.pointerId); }
  if (gd.active) { vt.add(e.timeStamp, e.clientY); pullTo(ty); }
});
let suppressClick = false;
function endGridMouse(cancelled) {
  if (!gd) return;
  const g = gd; gd = null;
  if (g.active) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 50); cancelled ? cancel() : pullEnd(); }
}
vG.addEventListener('pointerup', () => endGridMouse(false));
vG.addEventListener('pointercancel', () => endGridMouse(true));
vG.addEventListener('click', (e) => { if (suppressClick) { e.preventDefault(); e.stopPropagation(); } }, true);
vG.addEventListener('click', (e) => {
  const a = e.target.closest('.grid a');
  if (!a) return;
  e.preventDefault();                                              // the link stays in the HTML (middle-click, no JS); a plain click opens the highlight view
  openHL(+a.closest('li').dataset.i);
});

// touch screens scroll the grid natively; a downward pull takes over as soon as it reaches the top
vG.addEventListener('touchstart', (e) => {
  if (mode !== 'g' || busy || e.touches.length !== 1) { gt = null; return; }
  const t = e.touches[0];
  gt = { x0: t.clientX, y0: t.clientY, active: false, atTop: vG.scrollTop <= 0 };
  vt.reset(); vt.add(e.timeStamp, t.clientY);
}, { passive: true });
vG.addEventListener('touchmove', (e) => {
  if (!gt) return;
  const t = e.touches[0];
  if (!gt.atTop && vG.scrollTop <= 0) {
    gt.atTop = true; gt.x0 = t.clientX; gt.y0 = t.clientY;
    vt.reset(); vt.add(e.timeStamp, t.clientY);
    return;
  }
  const tx = t.clientX - gt.x0, ty = t.clientY - gt.y0;
  if (!gt.active && ty > 8 && ty > Math.abs(tx) * 1.2 && vG.scrollTop <= 0) gt.active = true;
  if (gt.active) { if (e.cancelable) e.preventDefault(); vt.add(e.timeStamp, t.clientY); pullTo(ty); }
}, { passive: false });
function endGridTouch(cancelled) { if (gt && gt.active) { cancelled ? cancel() : pullEnd(); } gt = null; }
vG.addEventListener('touchend', () => endGridTouch(false));
vG.addEventListener('touchcancel', () => endGridTouch(true));

// ----- wheel / trackpad -----
// The grid scrolls natively until an upward scroll reaches its top; further upward movement pulls back to the ring.
let wheelAcc = 0, wheelTimer = null;
function wheelPull(d) {
  if (busy) return;
  wheelAcc += d * 1.5;
  clearTimeout(wheelTimer);
  pullTo(wheelAcc);                                                           // gives way by itself once it has been pulled far enough
  if (busy) { wheelAcc = 0; return; }
  wheelTimer = setTimeout(() => { wheelAcc = 0; pullEnd(); }, 160);           // the scrolling stopped before the end = let go: snap back
}
deck.addEventListener('wheel', (e) => {
  if (mode === 'g') {
    if (!busy && vG.scrollTop <= 0 && e.deltaY < 0) { e.preventDefault(); wheelPull(-e.deltaY); }
    return;                                                                   // everything else: plain native scrolling
  }
  e.preventDefault();                                                         // the ring page does not scroll; it turns or pulls
  if (busy) return;
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { target = null; velocity -= e.deltaX * 0.01; idleAt = now; }
  else if (e.deltaY > 0) wheelPull(e.deltaY);
}, { passive: false });


// ================= highlight view: a click on any cover opens that release (styled like an Apple Music album page) =================
const hl = document.getElementById('hl');
const hlSheet = hl.querySelector('.hl-sheet'), hlCoverFrame = hl.querySelector('.hl-cover-frame'), hlCover = hl.querySelector('.hl-cover'), hlClose = hl.querySelector('.hl-close'), hlShare = hl.querySelector('.hl-share');
const hlCoverSpin = bindAprilSpin(hlCoverFrame);
const hlTracks = hl.querySelector('.hl-tracks'), hlLinks = hl.querySelector('.hl-links');
const LYRICS_MS = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 340;
function slideLyrics(li, open) {
  const btn = li.querySelector('.ly-btn'), panel = li.querySelector('.ly');
  const from = panel.hidden ? 0 : panel.offsetHeight;   // mid-slide this is wherever it has got to
  [panel, ...panel.children].forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
  panel.hidden = false;
  btn.setAttribute('aria-expanded', String(open));
  btn.textContent = open ? 'Hide lyrics' : 'Lyrics';
  li.classList.toggle('ly-open', open);
  if (!LYRICS_MS) { panel.hidden = !open; return 0; }
  const { frames, ms } = foldLines(panel, open, from);
  const slide = panel.animate(frames, { duration: ms, fill: 'both' });
  slide.onfinish = () => { if (!open) panel.hidden = true; slide.cancel(); };
  return ms;
}
// Each line folds out like the extra streaming buttons do; folding in is the same backwards, last line first.
// The panel's height (and so the row's tint) is keyed to the same moments, so its edge travels with the lines.
function foldLines(panel, open, from) {
  const lines = [...panel.children], full = panel.offsetHeight;
  const away = { opacity: 0, transform: 'translateY(-10px) scale(.94)' }, here = { opacity: 1, transform: 'none' };
  const top = (l) => l.offsetTop - lines[0].offsetTop;
  const shut = { height: '0px', paddingBottom: '0px' };
  const start = from ? { height: from + 'px' } : shut;
  if (open) {   // the stagger stops growing once it is past what fits on screen
    const step = 35, cap = 24, n = Math.min(lines.length, cap + 1), ms = (n - 1) * step + 180;
    lines.forEach((l, k) => l.animate([away, here], { duration: 180, delay: Math.min(k, cap) * step, easing: 'cubic-bezier(.2, .75, .25, 1)', fill: 'backwards' }));
    const edge = lines.slice(0, n).map((l, k) => ({ height: Math.max(from, top(l) + l.offsetHeight) + 'px', offset: (k * step + 90) / ms }));
    return { frames: [start, ...edge, { height: full + 'px', offset: 1 }], ms };
  }
  const view = panel.closest('.hl-sheet').getBoundingClientRect();
  const seen = lines.map((l) => { const r = l.getBoundingClientRect(); return r.bottom > view.top && r.top < view.bottom; });
  const first = seen.indexOf(true), last = seen.lastIndexOf(true), step = 20, cap = 12;
  const delay = (k) => Math.min(Math.max(last - k, 0), cap) * step;
  lines.forEach((l, k) => l.animate([here, away], { duration: 140, delay: delay(k), easing: 'cubic-bezier(.4, 0, .8, .4)', fill: 'forwards' }));
  if (first < 0) return { frames: [start, shut], ms: LYRICS_MS };
  const ms = delay(first) + 220, edge = [];
  for (let k = last; k >= Math.max(first, last - cap); k--) edge.push({ height: Math.min(from, top(lines[k])) + 'px', offset: (delay(k) + 70) / ms });
  return { frames: [start, ...edge, { ...shut, offset: 1 }], ms };
}
// When lyrics above fold away, keep the row that was clicked where it is on screen.
function holdInPlace(li, top, ms) {
  const sheet = li.closest('.hl-sheet'), until = performance.now() + ms + 60;
  const step = () => {
    sheet.scrollTop += li.getBoundingClientRect().top - top;
    if (performance.now() < until) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// A "Lyrics" toggle on a track row. Clicks inside it must not reach the row, which plays the preview.
function addLyrics(li, wrap, t) {
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'ly-btn'; btn.textContent = 'Lyrics'; btn.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('div');
  panel.className = 'ly'; panel.hidden = true;
  for (const text of t.lyrics.split('\n')) {
    const line = document.createElement('span'); line.className = 'ly-line'; line.textContent = text || '\u00a0';
    panel.append(line);
  }
  for (const el of [btn, panel]) for (const type of ['click', 'pointerdown', 'keydown']) el.addEventListener(type, (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
  btn.addEventListener('click', () => {
    const open = btn.getAttribute('aria-expanded') !== 'true';
    const others = open ? [...li.parentElement.children].filter((o) => o !== li && o.classList.contains('ly-open')) : [];
    const heldAt = others.length ? li.getBoundingClientRect().top : null;
    const closing = others.map((o) => slideLyrics(o, false));   // one song's lyrics at a time
    slideLyrics(li, open);
    if (heldAt !== null) holdInPlace(li, heldAt, Math.max(...closing));
  });
  wrap.append(btn); li.append(panel);
}
const detailsBox = hl.querySelector('.tl-details'), detailsBody = hl.querySelector('.tl-details-body'), tipEl = document.getElementById('tl-tip');
const moreBox = hl.querySelector('.hl-more'), moreTitle = hl.querySelector('.hl-more-title'), moreList = hl.querySelector('.hl-more-list');
let hlIdx = 0, hlLastFocus = null, refreshMore = null;
const isHLOpen = () => hl.classList.contains('open');

function hideTip() { if (tipEl) { tipEl.classList.remove('show'); tipEl.hidden = true; } }
function showTipFor(chip) {
  const tracks = chip && chip.dataset.tracks;
  if (!tracks || !tipEl) { hideTip(); return; }
  tipEl.textContent = tracks;
  tipEl.hidden = false;
  const rect = chip.getBoundingClientRect(), tipRect = tipEl.getBoundingClientRect(), pad = 12;
  const left = Math.max(pad, Math.min(innerWidth - tipRect.width - pad, rect.left + (rect.width - tipRect.width) / 2));
  let top = rect.top - tipRect.height - 8;
  if (top < pad) top = rect.bottom + 8;
  tipEl.style.left = `${Math.round(left)}px`;
  tipEl.style.top = `${Math.round(top)}px`;
  tipEl.classList.add('show');
}
if (detailsBody) {
  detailsBody.addEventListener('pointerover', (e) => { const chip = e.target.closest('.tl-chip[data-tracks]'); if (chip && !chip.contains(e.relatedTarget)) showTipFor(chip); });
  detailsBody.addEventListener('pointerout', (e) => { const chip = e.target.closest('.tl-chip[data-tracks]'); if (chip && !chip.contains(e.relatedTarget)) hideTip(); });
  detailsBody.addEventListener('focusin', (e) => { const chip = e.target.closest('.tl-chip[data-tracks]'); if (chip) showTipFor(chip); });
  detailsBody.addEventListener('focusout', (e) => { if (e.target.closest('.tl-chip[data-tracks]')) hideTip(); });
}
hlSheet.addEventListener('scroll', hideTip, { passive: true });

const ICON = {
  play: '<svg class="ic-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.8v14.4a1 1 0 0 0 1.5.86l12-7.2a1 1 0 0 0 0-1.72l-12-7.2A1 1 0 0 0 7 4.8z"/></svg>',
  pause: '<svg class="ic-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h3.4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm7.6 0H18a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3.4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/></svg>',
};
// ----- the accent colour of a release page comes from its own cover -----
const coverColours = new Map();                      // cover url -> [r, g, b]
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const sat = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, sat, l];
}
function hslToRgb(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
const lum = ([r, g, b]) => { const c = [r, g, b].map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
const contrastOnWhite = (rgb) => 1.05 / (lum(rgb) + .05);
function accentFrom(px) {                             // px: RGBA pixels of a small copy of the cover
  const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let n = 0, ar = 0, ag = 0, ab = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const r = px[i], g = px[i + 1], b = px[i + 2], [h, s, l] = rgbToHsl(r, g, b);
    n++; ar += r; ag += g; ab += b;
    const w = s * Math.pow(1 - Math.abs(2 * l - 1), 1.5);     // vivid, mid-light pixels count most; near white / black / gray barely count
    if (w < .004) continue;
    const bin = bins[Math.floor(h / 30) % 12];
    bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
  }
  const best = bins.reduce((a, b) => (b.w > a.w ? b : a), bins[0]);
  let h, s, l;
  if (n && best.w > n * .006) {                               // a real colour: the strongest hue on the cover
    [h, s, l] = rgbToHsl(best.r / best.w, best.g / best.w, best.b / best.w);
    s = Math.min(.85, Math.max(s, .45));
  } else {                                                    // a gray or colourless cover: keep it neutral
    [h, s, l] = rgbToHsl(ar / (n || 1), ag / (n || 1), ab / (n || 1));
    s = Math.min(s, .12);
  }
  l = Math.min(l, .52);
  let rgb = hslToRgb(h, s, l);
  while (contrastOnWhite(rgb) < 4.6 && l > .1) { l -= .02; rgb = hslToRgb(h, s, l); }     // always readable on the white sheet
  return rgb;
}
// accent colours picked by hand in the admin page win over the one taken from the cover
const accentPicked = new Map(data.filter((d) => /^#[0-9a-f]{6}$/i.test(d.accent || '')).map((d) => {
  let rgb = [1, 3, 5].map((i) => parseInt(d.accent.slice(i, i + 2), 16));
  for (let n = 0; n < 40 && contrastOnWhite(rgb) < 4.6; n++) rgb = rgb.map((v) => Math.round(v * .94));
  return [d.cover, rgb];
}));
function coverColour(src) {
  if (accentPicked.has(src)) return Promise.resolve(accentPicked.get(src));
  if (coverColours.has(src)) return Promise.resolve(coverColours.get(src));
  return new Promise((res) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';                              // Apple's and Deezer's image servers allow this
    im.onload = () => {
      try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 40;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(im, 0, 0, 40, 40);
        const rgb = accentFrom(cx.getImageData(0, 0, 40, 40).data);
        coverColours.set(src, rgb); res(rgb);
      } catch { res(null); }
    };
    im.onerror = () => res(null);
    im.src = src;
  });
}
const gridAccentLoaded = new WeakSet();
function loadGridAccent(item) {
  if (!item || gridAccentLoaded.has(item)) return;
  gridAccentLoaded.add(item);
  const release = data[Number(item.dataset.i)];
  if (!release || !release.cover) return;
  coverColour(release.cover).then((rgb) => {
    if (rgb) raStore(item, rgb);
  });
}
vG.addEventListener('pointerover', (e) => {
  const item = e.target.closest('.grid li');
  if (item && !item.contains(e.relatedTarget)) loadGridAccent(item);
});
vG.addEventListener('focusin', (e) => loadGridAccent(e.target.closest('.grid li')));

let lastAccent = null;
function setAccent(rgb) {
  lastAccent = rgb;
  const [r, g, b] = rgb ? tone(rgb) : (isDark() ? [200, 200, 204] : [58, 58, 60]);
  hl.style.setProperty('--accent', `rgb(${r}, ${g}, ${b})`);
  hl.style.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
}

const clock = (ms) => { const t = Math.round(ms / 1000); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const PREVIEW_SECONDS = 30;

// ----- 30 second previews, streamed straight from Apple Music (nothing is stored on this site) -----
const audio = new Audio();
audio.preload = 'none';
let nowPlaying = null, scrubbing = false, activeProg = null;
function clearPlaying() {
  if (nowPlaying) {
    nowPlaying.classList.remove('playing', 'paused');
    nowPlaying.style.removeProperty('--p');
    const duration = nowPlaying.querySelector('.trk-d');
    if (duration) duration.textContent = nowPlaying.dataset.fullTime || '';
  }
  nowPlaying = null;
}
function stopAudio() { audio.pause(); audio.removeAttribute('src'); audio.load(); clearPlaying(); }
function playRow(row) {
  const url = row && row.dataset.preview;
  if (!url) return;
  if (row === nowPlaying) {                 // same track: pause / resume
    if (audio.paused) { audio.play().catch(() => {}); row.classList.remove('paused'); row.classList.add('playing'); }
    else { audio.pause(); row.classList.remove('playing'); row.classList.add('paused'); }
      return;
  }
  clearPlaying();
  nowPlaying = row;
  row.classList.add('playing');
  const duration = row.querySelector('.trk-d');
  if (duration) duration.textContent = clock(PREVIEW_SECONDS * 1000);
  audio.src = url;
  audio.play().catch(() => { clearPlaying(); });
}
audio.addEventListener('timeupdate', () => {
  if (nowPlaying) {
    const duration = nowPlaying.querySelector('.trk-d');
    if (duration) duration.textContent = clock(Math.max(0, PREVIEW_SECONDS - audio.currentTime) * 1000);
    if (!scrubbing && audio.duration) nowPlaying.style.setProperty('--p', (audio.currentTime / audio.duration).toFixed(4));
  }
});
audio.addEventListener('ended', () => {     // roll on to the next track that has a preview
  const rows = [...hlTracks.children], i = rows.indexOf(nowPlaying);
  const next = rows.slice(i + 1).find((r) => r.dataset.preview);
  clearPlaying();
  if (next) playRow(next);
});
function seekToPointer(prog, clientX) {
  if (!nowPlaying || !isFinite(audio.duration) || audio.duration <= 0) return;
  const rect = prog.getBoundingClientRect();
  const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
  nowPlaying.style.setProperty('--p', ratio.toFixed(4));
  audio.currentTime = ratio * audio.duration;
}
hlTracks.addEventListener('pointerdown', (e) => {
  const prog = e.target.closest('.prog');
  if (!prog || prog.closest('li') !== nowPlaying) return;
  e.preventDefault(); e.stopPropagation();
  scrubbing = true; activeProg = prog;
  prog.setPointerCapture(e.pointerId);
  seekToPointer(prog, e.clientX);
});
hlTracks.addEventListener('pointermove', (e) => { if (scrubbing && activeProg) seekToPointer(activeProg, e.clientX); });
const endScrub = () => { scrubbing = false; activeProg = null; };
hlTracks.addEventListener('pointerup', endScrub);
hlTracks.addEventListener('pointercancel', endScrub);
hlTracks.addEventListener('click', (e) => {
  if (e.target.closest('.prog')) { e.stopPropagation(); return; }
  const row = e.target.closest('li');
  if (row && row.dataset.preview) playRow(row);
});

// ----- music videos (YouTube embeds, privacy mode) -----
const hlVideo = document.createElement('div');
hlVideo.className = 'hl-video'; hlVideo.setAttribute('role', 'dialog'); hlVideo.setAttribute('aria-modal', 'true'); hlVideo.setAttribute('aria-label', 'Music video');
hlVideo.innerHTML = '<div class="hl-video-box"><button class="hl-video-close" type="button" aria-label="Close video">\u00d7</button></div>';
document.body.append(hlVideo);
const videoOpen = () => hlVideo.classList.contains('open');
function openVideo(id, title) {
  stopAudio();
  const f = document.createElement('iframe');
  f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&modestbranding=1`;
  f.title = title || 'Music video'; f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; f.allowFullscreen = true;
  hlVideo.querySelector('.hl-video-box').append(f);
  hlVideo.classList.add('open');
  hlVideo.querySelector('.hl-video-close').focus();
}
function closeVideo() {
  hlVideo.classList.remove('open');
  hlVideo.querySelector('iframe')?.remove();   // removing the frame stops the video
}
hlVideo.querySelector('.hl-video-close').addEventListener('click', closeVideo);
hlVideo.addEventListener('click', (e) => { if (e.target === hlVideo) closeVideo(); });

function fillHL(i) {
  hideTip();
  stopAudio();
  const d = data[i], r = releases[i];
  hl.style.setProperty('--cover', `url("${d.cover}")`);
  setAccent(coverColours.get(d.cover) || null);
  coverColour(d.cover).then((rgb) => { if (rgb && hlIdx === i) setAccent(rgb); });
  hlCoverSpin.reset();
  hlCoverFrame.dataset.artist = d.artist;
  hlCover.src = d.cover; hlCover.alt = r.alt;
  if (hlCoverFrame.matches(':hover')) hlCoverSpin.start();
  hl.querySelector('.hl-title').textContent = d.title;
  const artist = hl.querySelector('.hl-artist');
  const artistName = d.artist || '';
  const handle = INSTAGRAM_HANDLES[artistName.toLowerCase()];
  artist.replaceChildren();
  if (handle) {
    const link = document.createElement('a');
    link.href = `https://www.instagram.com/${handle}/`;
    link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', `${artistName} on Instagram`);
    link.textContent = artistName;
    artist.append(link);
  } else artist.textContent = artistName;
  const meta = [TYPES[d.type] || d.type, d.date ? fmtLong(d.date) : ''].filter(Boolean).join(' \u00b7 ');
  hl.querySelectorAll('.hl-meta').forEach((el) => { el.textContent = meta; });
  const rows = d.tracks.length ? d.tracks : [{ title: d.title, preview: null, ms: 0 }];
  hlTracks.replaceChildren(...rows.map((t, n) => {
    const li = document.createElement('li');
    if (t.preview) {
      li.dataset.preview = t.preview;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'trk-btn'; b.setAttribute('aria-label', 'Play 30 second preview of ' + t.title);
      b.innerHTML = '<span class="trk-n">' + (n + 1) + '</span>' + ICON.play + ICON.pause;
      li.append(b);
    } else {
      const num = document.createElement('span'); num.className = 'trk-n'; num.textContent = String(n + 1); li.append(num);
    }
    const wrap = document.createElement('span'); wrap.className = 'trk-title-wrap';
    const name = document.createElement('span'); name.className = 'trk-t'; name.textContent = t.title; wrap.append(name);
    if (t.explicit) {
      const ex = document.createElement('span'); ex.className = 'trk-e'; ex.title = 'Explicit'; ex.setAttribute('aria-label', 'Explicit'); ex.textContent = 'E';
      wrap.append(ex);
    }
    li.append(wrap);
    const dur = document.createElement('span'); dur.className = 'trk-d'; dur.textContent = t.ms ? clock(t.ms) : ''; li.dataset.fullTime = dur.textContent; li.append(dur);
    const prog = document.createElement('span'); prog.className = 'prog'; li.append(prog);
    if (t.lyrics) addLyrics(li, wrap, t);
    return li;
  }));
  hlLinks.classList.remove('expanded');
  const links = d.links.filter((l) => l.name !== 'All platforms');
  const primaryNames = ['Spotify', 'Apple Music', 'YouTube Music'];
  links.sort((a, b) => {
    const ai = primaryNames.indexOf(a.name), bi = primaryNames.indexOf(b.name);
    return (ai < 0 ? primaryNames.length : ai) - (bi < 0 ? primaryNames.length : bi);
  });
  const items = links.map((l, i) => {
    const li = document.createElement('li'), a = document.createElement('a');
    a.href = l.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = l.name;
    if (i >= 3) {
      li.dataset.extra = '1';
      li.style.animationDelay = `${(i - 3) * 35}ms`;
    }
    li.append(a); return li;
  });
  if (items.length > 3) {
    const li = document.createElement('li'), more = document.createElement('button');
    more.type = 'button'; more.className = 'hl-more'; more.textContent = 'More';
    li.dataset.moreItem = '1';
    li.style.animationDelay = `${(items.length - 3) * 35}ms`;
    more.setAttribute('aria-expanded', 'false');
    let collapsing = false;
    const toggleNow = () => {
      const moving = [hlTracks, hl.querySelector('.hl-foot')].filter(Boolean);
      const before = moving.map((el) => el.getBoundingClientRect().top);
      const expanded = !hlLinks.classList.contains('expanded');
      hlLinks.classList.toggle('expanded', expanded);
      more.textContent = expanded ? 'Less' : 'More';
      more.setAttribute('aria-expanded', String(expanded));
      if (!RM) moving.forEach((el, n) => {
        const shift = before[n] - el.getBoundingClientRect().top;
        if (Math.abs(shift) < 1) return;
        el.animate(
          [{ transform: `translateY(${shift}px)` }, { transform: 'translateY(0)' }],
          { duration: 420, easing: 'cubic-bezier(.2, .75, .25, 1)' },
        );
      });
    };
    more.addEventListener('click', () => {
      if (collapsing) return;
      if (hlLinks.classList.contains('expanded') && !RM) {
        // fold in = the fold-out played backwards: the More button goes first, then the links from the last to the first,
        // then the list closes and the button lands in its new place the same way it appeared when unfolding
        collapsing = true;
        const extras = [...hlLinks.querySelectorAll('li[data-extra]')], moreLi = more.parentElement, n = extras.length;
        moreLi.style.animationDelay = '0ms';
        extras.forEach((li, k) => { li.style.animationDelay = `${(n - k) * 35}ms`; });
        hlLinks.classList.add('collapsing');
        setTimeout(() => {
          hlLinks.classList.remove('collapsing');
          extras.forEach((li, k) => { li.style.animationDelay = `${k * 35}ms`; });
          moreLi.style.animationDelay = `${n * 35}ms`;
          toggleNow();
          moreLi.animate([{ opacity: 0, transform: 'translateY(-10px) scale(.94)' }, { opacity: 1, transform: 'translateY(0) scale(1)' }], { duration: 180, easing: 'cubic-bezier(.2, .75, .25, 1)' });
          collapsing = false;
        }, n * 35 + 190);
        return;
      }
      toggleNow();
    });
    li.append(more); items.push(li);
  }
  hlLinks.replaceChildren(...items);

  if (detailsBox && detailsBody) {
    detailsBox.open = false;
    const sections = [];
    const showTrackHint = /^(album|ep)$/i.test(d.type || '');
    const people = new Map();
    const addPerson = (key, label, trackTitle) => {
      if (!people.has(key)) people.set(key, { label, tracks: new Set() });
      if (trackTitle) people.get(key).tracks.add(trackTitle);
    };
    for (const t of d.tracks || []) {
      for (const w of t.writers || []) if (w?.name) addPerson(`writer:${w.name}:${(w.role || []).join(',')}`, `${w.name} (${(w.role || []).join(', ') || 'writer'})`, t.title);
      for (const c of t.credits || []) if (c?.name) addPerson(`credit:${c.name}:${(c.role || []).join(',')}`, `${c.name} (${(c.role || []).join(', ') || 'credit'})`, t.title);
    }
    if (people.size) {
      const sec = document.createElement('section');
      const h = document.createElement('h3'); h.className = 'tl-sec-title'; h.textContent = 'Writers & Credits';
      const ul = document.createElement('ul'); ul.className = 'tl-chips';
      for (const entry of people.values()) {
        const li = document.createElement('li'); li.className = 'tl-chip'; li.textContent = entry.label;
        if (showTrackHint && entry.tracks.size) {
          const list = [...entry.tracks].join(' \u00b7 ');
          li.dataset.tracks = list; li.tabIndex = 0; li.setAttribute('aria-label', `${entry.label} — ${list}`);
        }
        ul.append(li);
      }
      sec.append(h, ul); sections.push(sec);
    }
    const infoEntries = [['Genre', d.genre], ['© Line', d.cLine]].filter(([, val]) => Boolean(val));
    if (infoEntries.length) {
      const dl = document.createElement('dl'); dl.className = 'tl-kv';
      for (const [label, val] of infoEntries) {
        const item = document.createElement('div');
        const dt = document.createElement('dt'); dt.textContent = label;
        const dd = document.createElement('dd'); dd.textContent = val;
        item.append(dt, dd); dl.append(item);
      }
      sections.push(dl);
    }
    detailsBody.replaceChildren(...sections);
    detailsBox.hidden = sections.length === 0;
  }

  if (moreBox && moreTitle && moreList) {
    const artistKey = (d.artist || '').trim().toLowerCase();
    const others = data
      .map((item, idx) => ({ item, idx }))
      .filter(({ item, idx }) => idx !== i && artistKey && (item.artist || '').trim().toLowerCase() === artistKey);
    const vids = artistKey ? data.flatMap((item, vi) => ((item.artist || '').trim().toLowerCase() === artistKey ? (item.videos || []).map((v) => ({ ...v, song: item.title, date: item.date, own: vi === i })) : [])) : [];
    if (others.length || vids.length) {
      let expanded = false;
      const head = moreBox.querySelector('.hl-more-head') || (() => {
        const div = document.createElement('div');
        div.className = 'hl-more-head';
        moreTitle.replaceWith(div);
        div.append(moreTitle);
        return div;
      })();
      let toggle = head.querySelector('.hl-more-toggle');
      if (!toggle) {
        toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'hl-more-toggle';
        head.append(toggle);
      }
      moreTitle.textContent = `More by ${d.artist}`;
      const renderMore = () => {
        const limit = 2;   // videos and releases share the same two-at-a-time limit
        const shown = others;
        const videoTiles = vids.map((v) => {
          const li = document.createElement('li'), btn = document.createElement('button');
          btn.type = 'button'; btn.addEventListener('click', () => openVideo(v.id, v.title || v.song));
          const cov = document.createElement('span'); cov.className = 'hl-more-cover';
          const img = document.createElement('img'); img.src = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`; img.alt = ''; img.decoding = 'async'; img.draggable = false;
          const play = document.createElement('span'); play.className = 'hl-more-play'; play.setAttribute('aria-hidden', 'true');
          cov.append(img, play);
          const name = document.createElement('span'); name.className = 'hl-more-name'; name.textContent = v.title || v.song;
          const kind = document.createElement('span'); kind.className = 'hl-more-year'; kind.textContent = 'Music video';
          btn.append(cov, name, kind); li.append(btn); return li;
        });
        const ownVideos = videoTiles.filter((_, k) => vids[k].own), otherVideos = videoTiles.filter((_, k) => !vids[k].own);   // this song's own video first, then the music, then the other videos
        const tiles = [...ownVideos, ...shown.map(({ item, idx }) => {
          const li = document.createElement('li');
          li.dataset.artist = item.artist || '';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.addEventListener('click', () => {
            hlIdx = idx;
            hl.classList.add('swap');
            if (releases[idx]?.slug) history.replaceState(null, '', '#' + releases[idx].slug);
            setTimeout(() => { fillHL(idx); hlSheet.scrollTop = 0; hl.classList.remove('swap'); }, 200);
          });
          const cov = document.createElement('span'); cov.className = 'hl-more-cover'; cov.dataset.artist = item.artist || '';
          const img = document.createElement('img'); img.src = item.cover; img.alt = item.title; img.decoding = 'async'; img.draggable = false;
          cov.append(img);
          const name = document.createElement('span'); name.className = 'hl-more-name'; name.textContent = item.title;
          coverColour(item.cover).then((rgb) => {
            if (rgb) raStore(btn, rgb);
          });
          const year = document.createElement('span'); year.className = 'hl-more-year'; year.textContent = item.date ? item.date.slice(0, 4) : '';
          btn.append(cov, name, year);
          li.append(btn);
          bindAprilSpin(li);
          return li;
        }), ...otherVideos];
        moreList.replaceChildren(...(expanded ? tiles : tiles.slice(0, limit)));
        toggle.hidden = tiles.length <= limit;
        toggle.textContent = expanded ? 'Show less' : 'Show more';
      };
      toggle.onclick = () => { expanded = !expanded; renderMore(); };
      refreshMore = renderMore;
      renderMore();
      moreBox.hidden = false;
    } else {
      refreshMore = null;
      moreList.replaceChildren();
      moreBox.hidden = true;
    }
  }
}
const fmtLong = (d) => { const t = new Date(d + 'T12:00:00'); return isNaN(t) ? d : t.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }); };
function openHL(i, syncHash = true) {
  if (window.__adminEdit && window.__adminEdit(i)) return;   // only set when this page is shown inside the admin editor
  hlIdx = i; hlLastFocus = document.activeElement;
  fillHL(i);
  hlSheet.scrollTop = 0;
  void hl.offsetWidth; // commit the hidden state so the opening opacity transition can run
  hl.classList.add('open');
  deck.inert = true;
  hlSheet.focus({ preventScroll: true });          // focus the sheet itself, so no button shows a focus ring
  if (syncHash && releases[i]?.slug) history.replaceState(null, '', '#' + releases[i].slug);
}
function closeHL(syncHash = true) {
  if (!isHLOpen()) return;
  hideTip();
  stopAudio();
  hl.classList.remove('open');
  deck.inert = false;
  if (syncHash && location.hash) history.replaceState(null, '', location.pathname + location.search);
  if (hlLastFocus && hlLastFocus.focus) hlLastFocus.focus({ preventScroll: true });
}
function stepHL(dir) {            // left / right arrow: browse the other releases without closing
  hlIdx = mod(hlIdx + dir, N);
  hl.classList.add('swap');
  if (releases[hlIdx]?.slug) history.replaceState(null, '', '#' + releases[hlIdx].slug);
  setTimeout(() => { fillHL(hlIdx); hlSheet.scrollTop = 0; hl.classList.remove('swap'); }, 200);
}
// desktop: an arrow shows while the pointer is over the background (that side's arrow), never over the card
hl.addEventListener('pointermove', (e) => {
  const onBackground = e.target === hl || e.target.classList.contains('hl-glow') || e.target.closest('.hl-edge');
  if (onBackground) hl.dataset.side = e.clientX < innerWidth / 2 ? 'prev' : 'next';
  else delete hl.dataset.side;
});
hl.addEventListener('pointerleave', () => { delete hl.dataset.side; });
if (N > 1) for (const [dir, side, label, path] of [[-1, 'prev', 'Previous release', 'M14.5 5l-7 7 7 7'], [1, 'next', 'Next release', 'M9.5 5l7 7-7 7']]) {
  const edge = document.createElement('button');
  edge.type = 'button'; edge.className = `hl-edge hl-edge-${side}`; edge.setAttribute('aria-label', label);
  edge.innerHTML = `<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg></span>`;
  edge.addEventListener('click', () => stepHL(dir));
  hl.append(edge);
}
function openFromHash() {
  const slug = location.hash.slice(1);
  if (!slug) { if (isHLOpen()) closeHL(false); return; }
  const idx = releases.findIndex((r) => r.slug === slug);
  if (idx !== -1) {
    angle = -idx * step; target = null; setRing(); assign();
    openHL(idx, false);
  }
}
addEventListener('hashchange', openFromHash);
hlClose.addEventListener('click', closeHL);
hlShare?.addEventListener('click', async () => {
  const release = releases[hlIdx];
  if (!release) return;
  const canonical = document.querySelector('link[rel="canonical"]')?.href || location.href;
  const url = new URL(`/${release.slug}/`, new URL(canonical).origin).href;
  const shareData = { title: `${release.title} — ${release.artist}`, url };
  if (navigator.share) {
    try { await navigator.share(shareData); return; }
    catch (error) { if (error?.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    hlShare.setAttribute('aria-label', 'Release link copied');
    hlShare.title = 'Release link copied';
    setTimeout(() => { hlShare.setAttribute('aria-label', 'Share this release'); hlShare.title = 'Share this release'; }, 1800);
  } catch {
    window.prompt('Copy this release link:', url);
  }
});
setTimeout(() => { let k = 0; const next = () => { if (k < N) coverColour(data[k++].cover).then(() => setTimeout(next, 60)); }; next(); }, 4000);
hl.addEventListener('click', (e) => { if (e.target === hl || e.target.classList.contains('hl-glow')) closeHL(); });   // a click outside the sheet closes it

// ----- keyboard -----
// I switches between light and dark
addEventListener('keydown', (e) => {
  if ((e.key !== 'i' && e.key !== 'I') || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  document.documentElement.classList.toggle('dark');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark() ? '#0b0b0c' : '#ffffff');
  document.querySelectorAll('.info, .grid li, .hl-more-list button').forEach((el) => { if (el._raw) raStore(el, el._raw); });
  if (hl) setAccent(lastAccent);
});

addEventListener('keydown', (e) => {
  if (videoOpen()) { if (e.key === 'Escape') { e.preventDefault(); closeVideo(); } return; }
  if (isHLOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeHL(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepHL(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stepHL(-1); }
    return;
  }
  if (busy) return;
  if (mode === 'c') {
    if (e.key === 'ArrowRight') { goTo(frontM() + 1); idleAt = performance.now(); }
    else if (e.key === 'ArrowLeft') { goTo(frontM() - 1); idleAt = performance.now(); }
    else if (e.key === 'Enter') { const f = slots.find((x) => x.rel === 0); if (f) openHL(mod(f.m, N)); }
    else if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); beginPull(); commit(); }
  } else if (e.key === 'Escape' || ((e.key === 'ArrowUp' || e.key === 'PageUp') && vG.scrollTop <= 0)) { e.preventDefault(); commit(); }
});
deck.addEventListener('dragstart', (e) => e.preventDefault());

// ================= frame loop =================
// hovering the front cover lights up its title and artist, the same colour as hovering the text itself
let hoverLi = null;
ring.addEventListener('pointerover', (e) => { hoverLi = e.target.closest('li'); });
ring.addEventListener('pointerleave', () => { hoverLi = null; info.classList.remove('hot'); });
function tick(t) {
  info.classList.toggle('hot', !!hoverLi && slots.some((x) => x.li === hoverLi && x.rel === 0));
  if (mode === 'c' || s > 0) {
    if (!rotating) {
      if (target !== null) {
        angle += (target - angle) * 0.12;
        if (Math.abs(target - angle) < 0.05) { angle = target; target = null; idleAt = t; }
      } else {
        angle += velocity; velocity *= 0.94;
        if (Math.abs(velocity) < 0.02 && !RM && t - idleAt > 2500) angle += AUTO;
      }
    }
    setRing();
    assign();
  }
  requestAnimationFrame(tick);
}
layout();
addEventListener('resize', () => { layout(); if (isHLOpen() && refreshMore) refreshMore(); });
setRing();
assign();   // fill the slots right away, don't wait for the first animation frame
openFromHash();
document.documentElement.classList.remove('js-booting');
requestAnimationFrame(tick);
