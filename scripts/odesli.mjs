// Odesli (song.link): give it one streaming link for a release, get back the same release on every major store.
// Needs a free API key (email developers@song.link) in the ODESLI_API_KEY environment variable.
export const PLATFORMS = {            // Odesli's name -> our key
  spotify: 'spotify', appleMusic: 'apple', amazonMusic: 'amazon', youtubeMusic: 'youtubeMusic',
  tidal: 'tidal', deezer: 'deezer', pandora: 'pandora', soundcloud: 'soundcloud', napster: 'napster',
  audiomack: 'audiomack', anghami: 'anghami',
};

// Turns Odesli's reply into { links: { spotify: url, ... }, page: 'https://song.link/...' }
export function mapOdesli(json) {
  const links = {};
  for (const [name, v] of Object.entries(json?.linksByPlatform || {})) {
    const key = PLATFORMS[name];
    if (key && v?.url) links[key] = v.url;
  }
  return { links, page: json?.pageUrl || null };
}

export async function lookup(url, key, getJson) {
  const q = new URLSearchParams({ url, userCountry: 'US', songIfSingle: 'true', key });
  const json = await getJson('https://api.song.link/v1-alpha.1/links?' + q);
  return json ? mapOdesli(json) : null;
}
