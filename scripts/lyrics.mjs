// Lyrics for the release page. data/lyrics.json holds what Too Lost has (released songs only);
// lyrics typed on the admin page live with the other hand edits and win over it.
import { lyricKey, tidy } from '../site/admin/lyrics.mjs';
import { releaseKey, bare } from './overrides.mjs';

const out = (r, today) => Boolean(r.date) && r.date <= today;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

export function fromCatalog(releases, catalog, today) {
  const result = {};
  const text = (t) => tidy(t?.lyrics?.content);
  for (const r of releases) {
    if (!out(r, today)) continue;
    const own = catalog.find((c) => r.upc && bare(c.upc) === bare(r.upc));
    const sameArtist = catalog.filter((c) => (c.participants || []).some((p) => norm(p?.name) && norm(r.artist).includes(norm(p.name))));
    for (const title of r.tracks || []) {
      const match = (list) => list.flatMap((c) => c?.tracks || []).find((t) => lyricKey(t.title) === lyricKey(title) && text(t));
      const t = match([own]) || match(sameArtist);
      if (t) (result[releaseKey(r)] ||= {})[lyricKey(title)] = text(t);
    }
  }
  return result;
}

// One string per track, '' where there is nothing to show.
export function lyricsFor(release, imported, today) {
  return (release.tracks || []).map((title) => {
    if (!out(release, today)) return '';
    const k = lyricKey(title), mine = release.lyrics?.[k];
    return tidy(mine ?? imported[releaseKey(release)]?.[k]);
  });
}
