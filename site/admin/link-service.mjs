// Which service a release link belongs to, from its address alone.
const SITES = {
  spotify: ['spotify.com', 'spotify.link', 'spoti.fi'], itunes: ['itunes.apple.com'], apple: ['apple.com'],
  youtubeMusic: ['youtube.com', 'youtu.be'], tidal: ['tidal.com'], deezer: ['deezer.com', 'deezer.page.link'],
  bandcamp: ['bandcamp.com'], pandora: ['pandora.com', 'pandora.app.link'], iheart: ['iheart.com'], soundcloud: ['soundcloud.com'],
  napster: ['napster.com'], audiomack: ['audiomack.com'], anghami: ['anghami.com'], trebel: ['trebel.io', 'trebel.music'],
  kkbox: ['kkbox.com', 'kkbox.fm'], nina: ['ninaprotocol.com'],
};

// { store } for a service we know, { name } for any other site, null while it is not yet a link
export function readLink(text) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : 'https://' + text.trim()); } catch { return null; }
  const host = url.hostname.replace(/^www\./, '');
  if (!/\.[a-z]{2,}$/.test(host)) return null;
  if (url.searchParams.get('app') === 'itunes') return { store: 'itunes' };
  if (/(^|\.)amazon\.[a-z.]+$|^amzn\.to$/.test(host)) return { store: 'amazon' };
  const known = Object.keys(SITES).find((k) => SITES[k].some((d) => host === d || host.endsWith('.' + d)));
  if (known) return { store: known };
  const parts = host.split('.'), main = parts[parts.length - (parts.at(-2) === 'co' || parts.at(-2) === 'com' ? 3 : 2)] || parts[0];
  return { name: main[0].toUpperCase() + main.slice(1) };
}
