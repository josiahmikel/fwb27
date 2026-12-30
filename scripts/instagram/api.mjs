// Instagram API with Instagram Login: https://developers.facebook.com/docs/instagram-platform/content-publishing
const HOST = 'https://graph.instagram.com';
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
  const userId = async () => {
    if (!me) {
      const j = await call(`${HOST}/${VERSION}/me?fields=user_id`);
      me = j.user_id || j.data?.[0]?.user_id;
      if (!me) throw new Error('Instagram did not return an account id.');
    }
    return me;
  };
  return {
    userId,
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
    // the refresh endpoint takes the key in the address; errors never include the address
    refresh: async () => (await call(`${HOST}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`)).access_token,
  };
}
