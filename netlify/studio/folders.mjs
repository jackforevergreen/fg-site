import { randomUUID, sign } from 'node:crypto';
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

export function refreshSlides(post, images) {
  const previous = post.allSlides ?? slidesFor(post);
  const unmatched = new Set(previous.keys());
  const oldToNew = new Map();
  const added = [];
  const slideOriginals = [];
  const allSlides = images.map((image, index) => {
    const oldIndex = [...unmatched].find(old => (post.slideOriginals?.[old] ?? previous[old]).path === image.path);
    if (oldIndex === undefined) {
      added.push(index);
      slideOriginals.push(null);
      return image;
    }
    unmatched.delete(oldIndex);
    oldToNew.set(oldIndex, index);
    slideOriginals.push(post.slideOriginals?.[oldIndex] ?? null);
    return previous[oldIndex];
  });
  if (!added.length && !unmatched.size) return null;
  const retained = (post.slideOrder ?? [...previous.keys()]).filter(index => oldToNew.has(index));
  const slideOrder = [...retained.map(index => oldToNew.get(index)), ...added];
  if (!slideOrder.length) slideOrder.push(0);
  const slides = slideOrder.map(index => allSlides[index]);
  const xOrder = post.xOrder?.map(position => slideOrder.indexOf(oldToNew.get(post.slideOrder[position])))
    .filter(position => position >= 0) ?? [];
  return {
    allSlides, slideOriginals, slideOrder, slides, image: slides[0],
    xOrder: xOrder.length ? xOrder : slides.slice(0, 4).map((_, index) => index),
  };
}

export function folderQueue(posts, today, start) {
  const postedToday = posts.filter(post => post.dispatchDay === today);
  const remaining = posts.filter(post => !post.dispatchDay && post.state !== 'skipped' && post.folderNumber >= start)
    .sort((a, b) => a.folderNumber - b.folderNumber);
  return { today: [...postedToday.sort((a, b) => a.folderNumber - b.folderNumber), ...remaining.slice(0, 3)],
    upcoming: remaining.slice(3, 3 + 6) };
}

export async function driveClient({ createFiles = false } = {}) {
  const credentials = JSON.parse(process.env.STUDIO_DRIVE_SERVICE_ACCOUNT || process.env.STUDIO_FIREBASE_SERVICE_ACCOUNT || '{}');
  const email = credentials.client_email ?? credentials.clientEmail;
  const key = credentials.private_key ?? credentials.privateKey;
  ensure(email && key, 503, 'Studio Drive access is not configured.');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const assertion = [encode({ alg: 'RS256', typ: 'JWT' }), encode({
    iss: email, scope: createFiles
      ? 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file'
      : 'https://www.googleapis.com/auth/drive.readonly',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 300,
  })].join('.');
  const token = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${assertion}.${sign('RSA-SHA256', Buffer.from(assertion), key).toString('base64url')}`,
    }),
  });
  ensure(token.ok, 503, 'Studio could not authorize Google Drive access.');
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
          fields: 'nextPageToken,incompleteSearch,files(id,name,mimeType,size,appProperties)', pageSize: 1000,
          ...(pageToken && { pageToken }),
        });
        const page = await response.json();
        ensure(Array.isArray(page.files) && !page.incompleteSearch, 502, 'Drive returned an incomplete folder listing.');
        files.push(...page.files);
        pageToken = page.nextPageToken;
      } while (pageToken);
      return files;
    },
    async newFileId() {
      const { ids } = await (await request('files/generateIds', { count: 1, space: 'drive' })).json();
      ensure(ids?.length === 1, 502, 'Drive could not reserve an ID for the edited photo.');
      return ids[0];
    },
    async saveEditedPhoto(id, parent, name, sourceKey, type, bytes) {
      ensure(createFiles, 500, 'Drive file creation was not enabled.');
      const boundary = randomUUID();
      const metadata = { id, name, parents: [parent], mimeType: type, appProperties: { studioEdit: sourceKey } };
      const url = new URL('https://www.googleapis.com/upload/drive/v3/files');
      url.search = new URLSearchParams({ uploadType: 'multipart', supportsAllDrives: true, fields: 'id' });
      const response = await fetch(url, {
        method: 'POST', signal: AbortSignal.timeout(12000), redirect: 'error',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: Buffer.concat([
          Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`),
          bytes,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
      if (response.status === 409) {
        const existing = await (await request(`files/${encodeURIComponent(id)}`, {
          supportsAllDrives: true, fields: 'id,parents,trashed,appProperties',
        })).json();
        ensure(!existing.trashed && existing.parents?.includes(parent) && existing.appProperties?.studioEdit === sourceKey,
          409, 'The edited Drive copy was moved or deleted.');
        return;
      }
      ensure(response.status !== 403 && response.status !== 404, 409,
        'Studio could not add the edited copy to Drive. Check that its Drive account can add files to this folder.');
      ensure(response.ok && (await response.json()).id, 502, 'Drive could not confirm the edited photo. Try saving again.');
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
