// The pictures of one own post: which are in it, which is showing, and who is tagged where.
const MOST_TAGS = 20;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const at = (v) => `${(v * 100).toFixed(1)}%`;

export const ALBUM_STYLE = `
  .ig .tagarea { position: relative; }
  .ig .tagarea.can { cursor: crosshair; }
  .ig .tag { position: absolute; transform: translate(-50%, 6px); display: flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 6px; background: rgba(22,22,24,.9); color: var(--ink); font-size: 12px; white-space: nowrap; cursor: default; }
  .ig .tag button { border: 0; background: none; color: inherit; cursor: pointer; padding: 0; font-size: 14px; }
  .ig .tag input { width: 130px; border: 0; background: none; color: inherit; font: inherit; outline: 0; }
  .ig .strip { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .ig .strip .pick { width: 48px; height: 48px; padding: 0; border: 2px solid transparent; border-radius: 8px; overflow: hidden; background: none; cursor: pointer; }
  .ig .strip .pick[aria-pressed="true"] { border-color: var(--ink); }
  .ig .strip .pick img { width: 100%; height: 100%; object-fit: cover; }
`;

// album: { list: [{ path?, url?, bytes?, tags: [] }], at: 0 }. It is changed in place; after() runs once the picture is drawn.
export function drawAlbum(frame, strip, album, { canEdit, after }) {
  const again = () => drawAlbum(frame, strip, album, { canEdit, after });
  album.at = Math.min(album.at, album.list.length - 1);
  const shown = album.list[album.at];
  const img = (p, id = '') => `<img ${id} ${p.url ? `src="${esc(p.url)}"` : `data-pic="${esc(p.path)}"`} alt="">`;
  frame.innerHTML = shown ? `<div class="tagarea ${canEdit ? 'can' : ''}">${img(shown, 'id="ig-shot"')}${shown.tags.map((t, i) => `<span class="tag" style="left:${at(t.x)};top:${at(t.y)}">${esc(t.username)}${canEdit ? `<button type="button" data-untag="${i}" aria-label="Remove tag ${esc(t.username)}">×</button>` : ''}</span>`).join('')}</div>` : '<img id="ig-shot" alt="">';
  strip.innerHTML = album.list.length > 1 ? album.list.map((p, i) => `<button type="button" class="pick" data-pick="${i}" aria-pressed="${i === album.at}" aria-label="Picture ${i + 1}">${img(p)}</button>`).join('')
    + (canEdit ? `${album.at ? '<button type="button" class="btn small" data-first>Make first</button>' : ''}<button type="button" class="btn small" data-drop>Remove</button>` : '') : '';
  strip.hidden = album.list.length < 2;

  strip.querySelectorAll('[data-pick]').forEach((b) => { b.onclick = () => { album.at = Number(b.dataset.pick); again(); }; });
  const first = strip.querySelector('[data-first]'), drop = strip.querySelector('[data-drop]');
  if (first) first.onclick = () => { album.list.unshift(...album.list.splice(album.at, 1)); album.at = 0; again(); };
  if (drop) drop.onclick = () => { album.list.splice(album.at, 1); again(); };

  const area = frame.querySelector('.tagarea');
  if (area && canEdit) {
    area.querySelectorAll('[data-untag]').forEach((b) => { b.onclick = (ev) => { ev.stopPropagation(); shown.tags.splice(Number(b.dataset.untag), 1); again(); }; });
    area.onclick = (ev) => {
      if (ev.target.closest('.tag') || shown.tags.length >= MOST_TAGS) return;
      const box = area.getBoundingClientRect(), share = (v) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
      const x = share((ev.clientX - box.left) / box.width), y = share((ev.clientY - box.top) / box.height);
      area.querySelector('.tag.new')?.remove();
      area.insertAdjacentHTML('beforeend', `<span class="tag new" style="left:${at(x)};top:${at(y)}"><input placeholder="username, then Enter" autocapitalize="off" autocomplete="off" spellcheck="false" aria-label="Username to tag"></span>`);
      const input = area.querySelector('.tag.new input');
      const add = () => {
        const username = input.value.trim().replace(/^@/, '');
        if (!/^[\w.]{1,30}$/.test(username)) return;
        input.onblur = null; shown.tags.push({ username, x, y }); again();
      };
      input.onkeydown = (k) => { if (k.key === 'Enter') { k.preventDefault(); add(); } if (k.key === 'Escape') { k.stopPropagation(); input.onblur = null; again(); } };
      input.onblur = add;
      input.focus();
    };
  }
  after();
}
