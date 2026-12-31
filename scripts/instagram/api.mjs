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
    // the posts on the profile, however they were made, newest first
    async recent(most = 300) {
      const still = (m) => (m?.media_type === 'VIDEO' ? m.thumbnail_url : m?.media_url) || '';
      const all = [];
      let url = `${HOST}/${VERSION}/${await userId()}/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_type,media_url,thumbnail_url}&limit=50`;
      while (url?.startsWith(HOST + '/') && all.length < most) {   // the key only ever goes to Instagram
        const page = await call(url);
        for (const m of page.data || []) {
          const cover = m.media_type === 'CAROUSEL_ALBUM' && m.children?.data?.[0];
          all.push({ id: m.id, caption: m.caption || '', image: still(cover || m), url: m.permalink, at: new Date(m.timestamp).toISOString() });
        }
        url = page.paging?.next;
      }
      return all.slice(0, most);
    },
    createContainer: async (imageUrl, caption) => (await call(`${HOST}/${VERSION}/${await userId()}/media`, { image_url: imageUrl, caption })).id,
    async waitReady(id) {
      for (let i = 0; i < 30; i++) {
        const { status_code: s } = await call(`${HOST}/${VERSION}/${id}?fields=status_code`);
        if (s === 'FINISHED') return;
        if (s === 'ERROR' || s === 'EXPIRED') throw new Error('Instagram could not process the image (' + s + ').');
        await sleep(10000);
      }
      throw new Error('Instagram was still processing the image after 5 minutes.');
    },
    publish: async (containerId) => (await call(`${HOST}/${VERSION}/${await userId()}/media_publish`, { creation_id: containerId })).id,
  };
}
