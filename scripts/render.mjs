// Writes site/index.html (covers-only 3D carousel) and site/feed.xml. No dependencies.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { releaseKey } from './overrides.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const slugify = (s, used) => {
  const base = String(s || 'release').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'release';
  let slug = base, n = 2;
  while (used.has(slug)) slug = `${base}-${n++}`;
  used.add(slug);
  return slug;
};
const isoDuration = (ms) => (ms > 0 ? `PT${Math.round(ms / 1000)}S` : undefined);
export const ORDER = ['spotify', 'apple', 'itunes', 'amazon', 'youtubeMusic', 'tidal', 'deezer', 'bandcamp', 'pandora', 'iheart', 'soundcloud', 'napster', 'audiomack', 'anghami', 'trebel', 'kkbox', 'nina'];

export const STORE_NAMES = { spotify: 'Spotify', apple: 'Apple Music', itunes: 'iTunes', amazon: 'Amazon Music', youtubeMusic: 'YouTube', tidal: 'Tidal', deezer: 'Deezer', bandcamp: 'Bandcamp', pandora: 'Pandora', iheart: 'iHeartRadio', soundcloud: 'SoundCloud', napster: 'Napster', audiomack: 'Audiomack', anghami: 'Anghami', trebel: 'Trebel', kkbox: 'KKBOX', nina: 'Nina' };

// Every place the release can be opened, best first. Spotify falls back to a search when we have no direct link.
export function storeLinks(r) {
  const links = { ...(r.links || {}) };
  if (!links.spotify) links.spotify = 'https://open.spotify.com/search/' + encodeURIComponent(`${r.artist} ${r.title}`);
  const known = Object.keys(links).filter((k) => links[k] && !ORDER.includes(k));   // stores we have no fixed place for go after the main ones
  return [...ORDER, ...known].filter((k) => links[k]).map((k) => ({ name: STORE_NAMES[k] || k, url: links[k] })).concat((r.customLinks || []).map((l) => ({ name: l.name, url: l.url })));
}

export const DEFAULT_INSTAGRAM = {
  'creaturethief': 'creaturethief', 'april fridae': 'aprilfridae', 'zaiyo': 'zaibbruhh', 'zayok': 'zayoklove', 'pestworldwide': 'pestworlwide',
  'stargirl mare': 'stargirl.mare1', 'stargirl ✰ mare': 'stargirl.mare1', 'plugp': 'p.avl_',
};

export function mainLink(r) {
  const k = ORDER.find((k) => r.links?.[k]);
  return k ? r.links[k] : 'https://open.spotify.com/search/' + encodeURIComponent(`${r.artist} ${r.title}`);
}

export async function render(root, config, releases) {
  const site = path.join(root, 'site');
  const assets = await Promise.all(['app.js', 'style.css'].map((f) => fs.readFile(path.join(site, f))));
  const v = createHash('sha256').update(Buffer.concat(assets)).digest('hex').slice(0, 12);
  const label = (r) => [r.artist, r.title].filter(Boolean).join(' — ');
  const covers = releases.filter((r) => r.cover);
  // One record per release, in the same order as the ring and the grid; the page script reads this for the highlight view.
  const data = covers.map((r) => ({
    key: releaseKey(r), ...(r.videos?.length ? { videos: r.videos } : {}), title: r.title, artist: r.artist, type: r.type, date: r.date, cover: r.cover, ...(r.accent ? { accent: r.accent } : {}),
    genre: r.genre || '', cLine: r.cLine || '',
    tracks: (r.tracks || []).map((t, i) => {
      const det = (r.trackDetails || [])[i] || {};
      return {
        title: t,
        preview: (r.previews || [])[i] || null,
        ms: (r.durations || [])[i] || 0,
        explicit: Boolean(det.explicit),
        writers: det.writers || [],
        credits: det.credits || [],
        ...(r.trackLyrics?.[i] ? { lyrics: r.trackLyrics[i] } : {}),
      };
    }).filter((t) => t.title),
    links: storeLinks(r),
  }));
  const dataJson = JSON.stringify(data).replace(/</g, '\\u003c');
  const instagramUrl = config.instagramUrl || 'https://www.instagram.com/friendswbears/';
  const contactEmail = config.contactEmail || 'hi@friendswithbears.com';
  const footerName = config.footerName || 'Friends With Bears Records';
  const handles = {};
  for (const [k, v] of Object.entries({ ...DEFAULT_INSTAGRAM, ...(config.instagram || {}) })) if (v) handles[k.toLowerCase()] = String(v).replace(/^@/, '');
  const settingsJson = JSON.stringify({ slots: config.slots || 10, spin: config.spin ?? 0.025, gridCols: config.gridCols || 0, coverScale: config.coverScale || 1, instagram: handles }).replace(/</g, '\\u003c');
  const items = covers.map((r) =>
    `<li data-title="${esc(r.title)}" data-artist="${esc(r.artist)}" data-date="${esc(r.date)}" data-type="${esc(r.type)}"><a href="${esc(mainLink(r))}" target="_blank" rel="noopener"><span class="ring-reflection"><span class="ring-crop"><img src="${esc(r.cover)}" alt="${esc(label(r))}" draggable="false"></span></span></a></li>`
  ).join('\n    ');

  const gridItems = covers.map((r, i) =>
    `<li data-i="${i}" data-artist="${esc(r.artist)}"><a href="${esc(mainLink(r))}" target="_blank" rel="noopener"><span class="g-cover"><img src="${esc(r.cover)}" alt="${esc(label(r))}" decoding="async" width="600" height="600" draggable="false"></span><span class="g-title">${esc(r.title)}</span><span class="g-artist">${esc(r.artist)}</span></a></li>`
  ).join('\n    ');

  const baseUrl = (config.siteUrl || '').replace(/\/+$/, '');
  const abs = (p) => (baseUrl ? `${baseUrl}${p.startsWith('/') ? p : '/' + p}` : p);
  const sitePath = (() => { try { return new URL(config.siteUrl).pathname.replace(/\/+$/, ''); } catch { return ''; } })();
  const rootPath = (p) => (/^covers\//.test(p || '') ? sitePath + '/' + p : p);
  const origin = (() => { try { return new URL(config.siteUrl).origin; } catch { return ''; } })();
  const ogImage = config.shareImage ? (/^https?:/.test(rootPath(config.shareImage)) ? rootPath(config.shareImage) : origin + rootPath(config.shareImage)) : (covers[0]?.cover || '');
  const faviconTag = config.favicon ? `<link rel="icon" href="${esc(rootPath(config.favicon))}">` : '';
  const usedSlugs = new Set();
  const releaseType = (t) => (/single/i.test(t) ? 'SingleRelease' : /ep/i.test(t) ? 'EPRelease' : 'AlbumRelease');
  const description = config.description || `Official releases from ${config.siteTitle}. Discover our artists, explore albums, EPs, and singles, and find links to listen.`;
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        name: config.siteTitle,
        sameAs: [instagramUrl],
        email: `mailto:${contactEmail}`,
      },
      {
        '@type': 'ItemList',
        name: `${config.siteTitle} Discography`,
        numberOfItems: covers.length,
        itemListElement: covers.map((r, i) => {
          const slug = slugify(r.title, usedSlugs);
          return {
            '@type': 'ListItem',
            position: i + 1,
            item: {
              '@type': 'MusicAlbum',
              name: r.title,
              byArtist: { '@type': 'MusicGroup', name: r.artist },
              albumReleaseType: releaseType(r.type),
              ...(r.date ? { datePublished: r.date } : {}),
              ...(r.genre ? { genre: r.genre } : {}),
              ...(r.cLine ? { copyrightNotice: r.cLine } : {}),
              image: r.cover,
              url: abs(`/${slug}/`),
              ...(r.tracks?.length ? {
                numTracks: r.tracks.length,
                track: r.tracks.map((t, ti) => ({
                  '@type': 'MusicRecording',
                  name: t,
                  ...(isoDuration((r.durations || [])[ti]) ? { duration: isoDuration((r.durations || [])[ti]) } : {}),
                })),
              } : {}),
            },
          };
        }),
      },
    ],
  }).replace(/</g, '\\u003c');

  const html = `<!doctype html>
<html lang="en" class="js-booting">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#ffffff">
<title>${esc(config.siteTitle)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index, follow">
${baseUrl ? `<link rel="canonical" href="${esc(baseUrl + '/')}">\n<meta property="og:url" content="${esc(baseUrl + '/')}">` : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(config.siteTitle)}">
<meta property="og:title" content="${esc(config.siteTitle)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${esc(ogImage)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(config.siteTitle)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(ogImage)}">
${faviconTag}
<link rel="alternate" type="application/rss+xml" title="${esc(config.siteTitle)}" href="feed.xml">
<link rel="stylesheet" href="style.css?v=${v}">
<script type="application/ld+json">${jsonLd}</script>
</head>
<body>
<h1 class="sr">${esc(config.siteTitle)}</h1>
<main id="deck">
<section class="layer view-carousel" aria-label="Releases">
  <div class="stage">
    <ul class="ring">
      ${items}
    </ul>
  </div>
  <div class="info" role="button" tabindex="0" aria-label="Open release details"><p class="i-title"></p><p class="i-artist"></p></div>
</section>
<section class="layer view-grid" aria-label="All releases" inert>
  <ul class="grid">
    ${gridItems}
  </ul>
  ${config.showFooter === false ? '' : `<footer class="grid-footer"><a href="${esc(instagramUrl)}" target="_blank" rel="noopener noreferrer">©<span class="grid-year">2026</span> ${esc(footerName)}</a> <span aria-hidden="true">·</span> <a href="mailto:${esc(contactEmail)}">Contact</a></footer>`}
</section>
</main>
<div id="hl" class="hl" role="dialog" aria-modal="true" aria-label="Release">
  <div class="hl-glow" aria-hidden="true"></div>
  <div class="hl-sheet" tabindex="-1">
    <button class="hl-share" type="button" aria-label="Share this release" title="Share this release"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.7 10.6 6.6-4.2M8.7 13.4l6.6 4.2"/></svg></button>
    <button class="hl-close" type="button" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button>
    <div class="hl-body">
      <div class="hl-side">
        <div class="hl-cover-frame"><img class="hl-cover" alt="" draggable="false"></div>
        <section class="hl-more" hidden>
          <h3 class="hl-more-title"></h3>
          <ul class="hl-more-list"></ul>
        </section>
      </div>
      <div class="hl-main">
        <div class="hl-head">
          <h2 class="hl-title"></h2>
          <p class="hl-artist"></p>
          <p class="hl-meta hl-meta-desktop"></p>
        </div>
        <ol class="hl-tracks"></ol>
        <ul class="hl-links"></ul>
        <div class="hl-foot">
          <p class="hl-meta hl-meta-mobile"></p>
          <details class="tl-details" hidden>
            <summary>Details</summary>
            <div class="tl-details-body"></div>
          </details>
        </div>
      </div>
    </div>
  </div>
</div>
<div class="tl-tip" id="tl-tip" role="tooltip" hidden></div>
<script type="application/json" id="releases-data">${dataJson}</script>
<script type="application/json" id="site-settings">${settingsJson}</script>
<script src="app.js?v=${v}" defer></script>
</body>
</html>
`;
  await fs.writeFile(path.join(site, 'index.html'), html);

  const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${esc(config.siteTitle)}</title><link>./</link><description>New releases</description>
${releases.slice(0, 50).map((r) => `<item><title>${esc(label(r))}</title><link>${esc(mainLink(r))}</link><guid isPermaLink="false">${esc(r.id)}</guid><pubDate>${new Date(r.date || r.firstSeen).toUTCString()}</pubDate></item>`).join('\n')}
</channel></rss>
`;
  await fs.writeFile(path.join(site, 'feed.xml'), feed);

  const lastmod = covers[0]?.date || new Date().toISOString().slice(0, 10);
  const slugUsed = new Set();
  const releasePages = covers.map((r) => ({ r, slug: slugify(r.title, slugUsed) }));
  const releaseSlugs = new Set(releasePages.map(({ slug }) => slug));
  for (const entry of await fs.readdir(site, { withFileTypes: true })) {
    if (!entry.isDirectory() || releaseSlugs.has(entry.name)) continue;
    const oldPage = path.join(site, entry.name, 'index.html');
    const oldHtml = await fs.readFile(oldPage, 'utf8').catch(() => '');
    if (oldHtml.includes('<!-- Generated release landing page -->')) {
      await fs.rm(path.join(site, entry.name), { recursive: true, force: true });
    }
  }

  for (const { r, slug } of releasePages) {
    const dir = path.join(site, slug);
    await fs.mkdir(dir, { recursive: true });
    const rTitle = `${r.title} — ${r.artist} | ${config.siteTitle}`;
    const rDesc = `Listen to ${r.title} by ${r.artist}, released by ${config.siteTitle}. Explore the track list and streaming links.`;
    const rUrl = abs(`/${slug}/`);
    const rLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'MusicAlbum',
      name: r.title,
      byArtist: { '@type': 'MusicGroup', name: r.artist },
      albumReleaseType: releaseType(r.type),
      ...(r.date ? { datePublished: r.date } : {}),
      ...(r.genre ? { genre: r.genre } : {}),
      ...(r.cLine ? { copyrightNotice: r.cLine } : {}),
      image: r.cover,
      url: rUrl,
      ...(r.tracks?.length ? {
        numTracks: r.tracks.length,
        track: r.tracks.map((track, ti) => ({
          '@type': 'MusicRecording',
          name: track,
          ...(isoDuration((r.durations || [])[ti]) ? { duration: isoDuration((r.durations || [])[ti]) } : {}),
        })),
      } : {}),
    }).replace(/</g, '\\u003c');
    const releaseHtml = html
      .replace('<!doctype html>', '<!doctype html>\n<!-- Generated release landing page -->')
      .replace(`<title>${esc(config.siteTitle)}</title>`, `<title>${esc(rTitle)}</title>`)
      .replace(`content="${esc(description)}"`, `content="${esc(rDesc)}"`)
      .replaceAll(`href="${esc(baseUrl + '/')}"`, `href="${esc(rUrl)}"`)
      .replace(`<meta property="og:url" content="${esc(baseUrl + '/')}">`, `<meta property="og:url" content="${esc(rUrl)}">`)
      .replace('<meta property="og:type" content="website">', '<meta property="og:type" content="music.album">')
      .replace(`<meta property="og:title" content="${esc(config.siteTitle)}">`, `<meta property="og:title" content="${esc(r.title)} — ${esc(r.artist)}">`)
      .replaceAll(`<meta property="og:description" content="${esc(description)}">`, `<meta property="og:description" content="${esc(rDesc)}">`)
      .replace(`<meta property="og:image" content="${esc(ogImage)}">`, `<meta property="og:image" content="${esc(r.cover)}">`)
      .replace(`<meta name="twitter:title" content="${esc(config.siteTitle)}">`, `<meta name="twitter:title" content="${esc(r.title)} — ${esc(r.artist)}">`)
      .replaceAll(`<meta name="twitter:description" content="${esc(description)}">`, `<meta name="twitter:description" content="${esc(rDesc)}">`)
      .replace(`<meta name="twitter:image" content="${esc(ogImage)}">`, `<meta name="twitter:image" content="${esc(r.cover)}">`)
      .replace(`<script type="application/ld+json">${jsonLd}</script>`, `<script type="application/ld+json">${rLd}</script>`)
      .replace('href="feed.xml"', 'href="../feed.xml"')
      .replace('href="style.css?', 'href="../style.css?')
      .replace('src="app.js?', 'src="../app.js?')
      .replace('<button class="hl-close" type="button" aria-label="Close">', '<a class="hl-close" href="../" aria-label="Back to discography">')
      .replace('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button>', '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></a>')
      .replace('<script src="../app.js?', `<script>history.replaceState(null, '', '#${esc(slug)}');</script>\n<script src="../app.js?`);
    await fs.writeFile(path.join(dir, 'index.html'), releaseHtml);
  }

  const urls = [
    `<url><loc>${esc(abs('/'))}</loc><lastmod>${esc(lastmod)}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    ...releasePages.map(({ r, slug }) => `<url><loc>${esc(abs(`/${slug}/`))}</loc><lastmod>${esc(r.date || lastmod)}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`),
  ];
  await fs.writeFile(path.join(site, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${urls.join('\n  ')}\n</urlset>\n`);
  await fs.writeFile(path.join(site, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${abs('/sitemap.xml')}\n`);
}
