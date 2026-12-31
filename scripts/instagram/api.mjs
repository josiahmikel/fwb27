// Instagram API with Unified Login (graph.facebook.com): https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login
const HOST = 'https://graph.facebook.com';
const VERSION = 'v27.0';

export function makeApi({ token, fetch = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let me;
  const call = async (url, body) => {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.error) {
      const why = j.error?.error_user_msg || j.error?.message || j.error_message || 'no details';
      throw new Error(`Instagram said ${res.status}: ${String(why).replaceAll(token, '[key]')}`);
    }
    return j;
  };
  const account = async () => {
    if (!me) {
      const list = (await call(`${HOST}/${VERSION}/me/assigned_instagram_accounts?fields=id,username`)).data || [];
      if (!list.length) throw new Error('This key has no Instagram account assigned to it.');
      if (list.length > 1) throw new Error('This key reaches more than one Instagram account: ' + list.map((a) => a.username).join(', '));
      me = list[0];
    }
    return me;
  };
  const userId = async () => (await account()).id;
  return {
    account,
    userId,
    // what shows on the profile: your own posts, and other accounts' posts you accepted as a collaborator. Newest first.
    async recent({ most = 300, known = new Map() } = {}) {
      const still = (m) => (m?.media_type === 'VIDEO' ? m.thumbnail_url : m?.media_url) || '';
      const { id, username: me } = await account();
      const list = async (edge, fields) => {
        const all = [];
        let url = `${HOST}/${VERSION}/${id}/${edge}?fields=${fields}&limit=50`;
        while (url?.startsWith(HOST + '/') && all.length < most) {   // the key only ever goes to Instagram
          const page = await call(url);
          for (const m of page.data || []) {
            const cover = m.media_type === 'CAROUSEL_ALBUM' && m.children?.data?.[0];
            const clip = cover || m, reel = clip.media_type === 'VIDEO', video = reel && clip.media_url;   // Instagram withholds it for licensed music
            all.push({ id: m.id, caption: m.caption || '', image: still(clip), url: m.permalink, at: new Date(m.timestamp).toISOString(), ...(reel ? { reel } : {}), ...(video ? { video } : {}), by: m.username });
          }
          url = page.paging?.next;
        }
        return all;
      };
      const fields = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,username';
      const mine = await list('media', fields + ',children{media_type,media_url,thumbnail_url}');
      let shared = [];
      try { shared = await list('collaborative_media', fields); }
      catch (e) { console.log('Could not read collab posts: ' + e.message); }
      // everyone on a collab post, the owner first. Only the owner may list collaborators, so another account's post is it and you.
      const others = async (post) => {
        if (known.has(post.id)) return known.get(post.id).names;
        try {
          const found = (await call(`${HOST}/${VERSION}/${post.id}/collaborators`)).data || [];
          const accepted = found.filter((c) => c.invite_status !== 'Pending').map((c) => c.username).filter(Boolean);
          return accepted.length ? [me, ...accepted] : undefined;
        } catch (e) { console.log('Could not read a post’s collaborators: ' + e.message); }
      };
      const all = [];
      for (const [posts, theirs] of [[mine, false], [shared, true]]) for (const { by, ...post } of posts) {
        const names = theirs ? (by ? [by, me] : undefined) : await others(post);
        all.push(names ? { ...post, names } : post);
      }
      return all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, most);
    },
    // a video's bytes go straight to Instagram, so it never has to be public anywhere else
    async createVideo(bytes, caption, collaborators) {
      const { id, uri } = await call(`${HOST}/${VERSION}/${await userId()}/media`, { media_type: 'REELS', upload_type: 'resumable', caption, collaborators });
      if (!uri?.startsWith('https://rupload.facebook.com/')) throw new Error('Instagram gave nowhere to send the video.');
      const res = await fetch(uri, { method: 'POST', headers: { Authorization: 'OAuth ' + token, offset: '0', file_size: String(bytes.length) }, body: bytes, signal: AbortSignal.timeout(10 * 60e3) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.success) throw new Error(`Instagram would not take the video (${res.status}): ${String(j.debug_info?.message || j.message || 'no details').replaceAll(token, '[key]')}`);
      return id;
    },
    createContainer: async (imageUrl, caption, collaborators, tags) => (await call(`${HOST}/${VERSION}/${await userId()}/media`, { image_url: imageUrl, caption, collaborators, user_tags: tags })).id,
    async createCarousel(items, caption, collaborators) {
      const media = `${HOST}/${VERSION}/${await userId()}/media`, children = [];
      for (const { url, tags } of items) {
        const { id } = await call(media, { image_url: url, is_carousel_item: true, user_tags: tags });
        await this.waitReady(id);
        children.push(id);
      }
      return (await call(media, { media_type: 'CAROUSEL', children: children.join(','), caption, collaborators })).id;
    },
    async waitReady(id) {
      for (let i = 0; i < 30; i++) {
        const { status_code: s } = await call(`${HOST}/${VERSION}/${id}?fields=status_code`);
        if (s === 'FINISHED') return;
        if (s === 'ERROR' || s === 'EXPIRED') throw new Error('Instagram could not process the post (' + s + ').');
        await sleep(10000);
      }
      throw new Error('Instagram was still processing the post after 5 minutes.');
    },
    publish: async (containerId) => (await call(`${HOST}/${VERSION}/${await userId()}/media_publish`, { creation_id: containerId })).id,
  };
}
