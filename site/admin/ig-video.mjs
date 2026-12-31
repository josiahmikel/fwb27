// A video stays in Google Drive until it is posted: the owner saves its link, the posting job fetches it.
const MOST = 300e6;   // Instagram's limit for a Reel

// the file's id in a share link, or '' for anything else
export function driveId(link) {
  let url;
  try { url = new URL(String(link).trim()); } catch { return ''; }
  if (url.hostname !== 'drive.google.com') return '';
  return (url.pathname.match(/^\/file\/d\/([\w-]{20,})/) || [])[1] || (/^\/(open|uc)$/.test(url.pathname) && /^[\w-]{20,}$/.test(url.searchParams.get('id') || '') ? url.searchParams.get('id') : '');
}
export const driveLink = (id) => `https://drive.google.com/file/d/${id}/view`;
export const drivePlayer = (id) => `https://drive.google.com/file/d/${id}/preview`;
export const driveStill = (id) => `https://drive.google.com/thumbnail?id=${id}&sz=w640`;
// confirm=t skips the "too large to scan" page Drive shows for big files
export const driveDownload = (id) => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;

export async function fetchVideo(id, { fetch = globalThis.fetch } = {}) {
  const r = await fetch(driveDownload(id), { signal: AbortSignal.timeout(10 * 60e3) });
  if (!r.ok) throw new Error(`Google Drive said ${r.status} for the video.`);
  if (/^text\/html/.test(r.headers.get('content-type') || '')) throw new Error('Google Drive did not give the video. Set its sharing to Anyone with the link.');
  const tooBig = () => new Error('The video is over 300 MB.');
  if (Number(r.headers.get('content-length')) > MOST) throw tooBig();
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length > MOST) throw tooBig();
  return bytes;
}

// Instagram holds back the file of a post with licensed music; its own embed still plays it
export function instagramPlayer(link) {
  const m = String(link).match(/^https:\/\/www\.instagram\.com\/(p|reel|tv)\/([\w-]+)\/?$/);
  return m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed/` : '';
}

// Instagram's API drops the @ from another account's caption: put it back before usernames we know
export function mentions(caption, names) {
  const known = names.filter(Boolean).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.]/g, '\\.'));
  return known.length ? caption.replace(new RegExp(`(?<![\\w.@#/])(${known.join('|')})(?![\\w@/]|\\.\\w)`, 'gi'), '@$1') : caption;
}

// the accounts to invite onto a post, as typed: Instagram takes up to 3
export function collaborators(text) {
  const names = [];
  for (const name of String(text).split(/[\s,]+/).map((n) => n.replace(/^@/, '')).filter(Boolean)) {
    if (!/^[\w.]{1,30}$/.test(name)) throw new Error(`“${name}” is not an Instagram username.`);
    if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  if (names.length > 3) throw new Error('You can invite up to 3 collaborators.');
  return names;
}
