import { sign } from 'node:crypto';
import { ensure, MAX_IMAGE, mime } from './model.mjs';

export const folderNumber = name => Number(/^(\d+)(?=\s|[-_.]|$)/.exec(name)?.[1]) || null;
export const mediaLimits = { x: 4, instagram: 10, facebook: 10, threads: 10, tiktok: 35, 'youtube-community': 10 };
export const slidesFor = post => post.slides ?? [post.image];
export const publicationSlides = (post, destination) => {
  const slides = slidesFor(post);
  if (destination !== 'x') return slides;
  return post.xOrder ? post.xOrder.map(index => slides[index]) : slides.slice(0, 4);
};

export function orderSlides(images, cover) {
  const first = Number.isInteger(cover) && cover >= 0 && cover < images.length ? cover : 0;
  const slideOrder = [first, ...images.map((_, index) => index).filter(index => index !== first)];
  return { slideOrder, slides: slideOrder.map(index => images[index]) };
}

export function folderQueue(posts, today, start) {
  const postedToday = posts.filter(post => post.dispatchDay === today);
  const remaining = posts.filter(post => !post.dispatchDay && post.state !== 'skipped' && post.folderNumber >= start)
    .sort((a, b) => a.folderNumber - b.folderNumber);
  return { today: [...postedToday.sort((a, b) => a.folderNumber - b.folderNumber), ...remaining.slice(0, Math.max(0, 3 - postedToday.length))],
    upcoming: remaining.slice(Math.max(0, 3 - postedToday.length), Math.max(0, 3 - postedToday.length) + 6) };
}

export async function driveClient() {
  const credentials = JSON.parse(process.env.STUDIO_DRIVE_SERVICE_ACCOUNT || process.env.STUDIO_FIREBASE_SERVICE_ACCOUNT || '{}');
  const email = credentials.client_email ?? credentials.clientEmail;
  const key = credentials.private_key ?? credentials.privateKey;
  ensure(email && key, 503, 'Studio Drive access is not configured.');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const assertion = [encode({ alg: 'RS256', typ: 'JWT' }), encode({
    iss: email, scope: 'https://www.googleapis.com/auth/drive.readonly',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 300,
  })].join('.');
  const token = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${assertion}.${sign('RSA-SHA256', Buffer.from(assertion), key).toString('base64url')}`,
    }),
  });
  ensure(token.ok, 503, 'Studio could not authorize read-only Google Drive access.');
  const { access_token: accessToken } = await token.json();
  async function request(path, query) {
    const url = new URL(`https://www.googleapis.com/drive/v3/${path}`);
    url.search = new URLSearchParams(query);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000), redirect: 'error',
    });
    ensure(response.status !== 404 && response.status !== 403, 502,
      `Studio’s Drive account (${email}) could not access Downloaded Photos. Check its Viewer access and that the Drive API is enabled.`);
    ensure(response.ok, 502, 'Studio could not read Google Drive. Try again.');
    return response;
  }
  return {
    async children(parent) {
      const metadata = await (await request(`files/${encodeURIComponent(parent)}`, {
        fields: 'id,driveId,capabilities(canListChildren)', supportsAllDrives: true,
      })).json();
      ensure(metadata.id === parent && metadata.capabilities?.canListChildren !== false, 502,
        `Studio’s Drive account (${email}) cannot list that folder. Check its Viewer access.`);
      const files = [];
      let pageToken;
      do {
        const response = await request('files', {
          q: `'${parent}' in parents and trashed = false`, supportsAllDrives: true, includeItemsFromAllDrives: true,
          ...(metadata.driveId && { corpora: 'drive', driveId: metadata.driveId }),
          fields: 'nextPageToken,incompleteSearch,files(id,name,mimeType,size)', pageSize: 1000,
          ...(pageToken && { pageToken }),
        });
        const page = await response.json();
        ensure(Array.isArray(page.files) && !page.incompleteSearch, 502, 'Drive returned an incomplete folder listing.');
        files.push(...page.files);
        pageToken = page.nextPageToken;
      } while (pageToken);
      return files;
    },
    async text(file, limit = 200_000) {
      ensure(file.mimeType === 'application/vnd.google-apps.document' || file.mimeType === 'text/plain', 415,
        'The script must be a Google Doc or a plain text file.');
      const response = file.mimeType === 'text/plain'
        ? await request(`files/${encodeURIComponent(file.id)}`, { alt: 'media', supportsAllDrives: true })
        : await request(`files/${encodeURIComponent(file.id)}/export`, { mimeType: 'text/plain' });
      const text = (await response.text()).replace(/^﻿/, '').trim();
      ensure(text.length <= limit, 413, 'The script is too long. Keep it under 200,000 characters.');
      return text;
    },
    async storyboardAudio(id, limit) {
      const parent = process.env.STUDIO_VOICEOVER_FOLDER;
      ensure(parent, 503, 'Voiceover Drive folder is not configured.');
      const file = await (await request('files/' + encodeURIComponent(id), {
        fields: 'name,parents,mimeType,size,trashed', supportsAllDrives: true,
      })).json();
      ensure(!file.trashed && file.parents?.includes(parent), 403, 'Choose a file in the approved Voiceovers folder.');
      ensure(file.mimeType.startsWith('audio/') && /[.](mp3|m4a|wav)$/i.test(file.name) &&
        Number(file.size) > 0 && Number(file.size) <= limit, 400, 'Choose MP3, WAV or M4A up to 24 MiB.');
      const response = await request('files/' + encodeURIComponent(id), { alt: 'media', supportsAllDrives: true });
      const bytes = Buffer.from(await response.arrayBuffer());
      ensure(bytes.length === Number(file.size), 409, 'The recording changed during import.');
      return { name: file.name, bytes };
    },
    async photo(file) {
      ensure(mime.safeParse(file.mimeType).success && Number(file.size) > 0 && Number(file.size) <= MAX_IMAGE,
        413, 'A folder image exceeds the 4 MiB limit or uses an unsupported format.');
      const response = await request(`files/${encodeURIComponent(file.id)}`, { alt: 'media', supportsAllDrives: true });
      const bytes = Buffer.from(await response.arrayBuffer());
      ensure(bytes.length === Number(file.size), 409, 'A Drive photo changed during import. Try again.');
      return { type: file.mimeType, base64: bytes.toString('base64') };
    },
  };
}
