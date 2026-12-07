import { ensure } from './model.mjs';

const API = 'https://postonce.to/api/public/v1';

async function api(path, { method = 'GET', body, key } = {}) {
  const token = process.env.STUDIO_POSTONCE_API_KEY;
  ensure(token, 503, 'PostOnce is not configured.');
  const response = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body && { 'Content-Type': 'application/json' }),
      ...(key && { 'Idempotency-Key': key }),
    },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  ensure(response.ok, 502, `PostOnce returned HTTP ${response.status}. Check delivery before retrying.`);
  return (await response.json()).data;
}

export async function uploadMedia(image, bytes) {
  const extension = image.type.split('/')[1];
  const media = await api('/media/uploads', {
    method: 'POST',
    body: { filename: `forevergreen.${extension}`, content_type: image.type },
  });
  const url = new URL(media.upload.signedUrl);
  ensure(url.protocol === 'https:' && url.hostname.endsWith('.supabase.co'), 502, 'Unexpected PostOnce upload host.');
  const upload = await fetch(url, {
    method: 'PUT', headers: { 'Content-Type': image.type }, body: bytes,
    redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  ensure(upload.ok, 502, 'PostOnce could not receive the image.');
  return (await api(`/media/${encodeURIComponent(media.media_id)}`)).public_url;
}

export const createPost = (key, account, content, url) => api('/posts', {
  method: 'POST', key,
  body: { external_id: key, content, media: [url].flat().map(url => ({ url, type: 'image' })), targets: [{ account_id: account }] },
});

export const getPost = id => api(`/posts/${encodeURIComponent(id)}`);

export const listAccounts = () => api('/accounts');
