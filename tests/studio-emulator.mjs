// Run against disposable Firebase Auth, Firestore and Storage emulators.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import handler from '../netlify/functions/studio.mjs';

for (const key of ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) {
  assert.match(process.env[key] || '', /^(localhost|127\.0\.0\.1):\d+$/, `Set ${key} to a local emulator`);
}
const project = 'demo-forevergreen-studio';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.STUDIO_FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
  projectId: project, clientEmail: `emulator@${project}.iam.gserviceaccount.com`,
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
});
process.env.STUDIO_STORAGE_BUCKET = `${project}.appspot.com`;
process.env.STUDIO_DOT_TOKEN = randomUUID() + randomUUID();
process.env.STUDIO_LIVE_PUBLISHING = 'false';

const dot = process.env.STUDIO_DOT_TOKEN;
let admin;
let normal;
const apiHost = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1`;
const runId = randomUUID();
const image = {
  type: 'image/png',
  base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEvkAAAAASUVORK5CYII=',
};
const flags = { factual: ['Verify the claim.'], attribution: ['Confirm photo credit.'] };

async function call(action, { method, token = admin, payload, params } = {}, status = 200) {
  const query = new URLSearchParams(params);
  const path = action.startsWith('/') ? action : `/api/studio?action=${action}`;
  const url = `https://studio.example${path}${query.size ? (path.includes('?') ? '&' : '?') + query : ''}`;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const request = new Request(url, {
    method: method || (payload ? 'POST' : 'GET'),
    headers: { ...headers, ...(payload && { 'Content-Type': 'application/json' }) },
    body: payload && JSON.stringify(payload),
  });
  const response = await handler(request);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  if (response.headers.get('Content-Type') === 'image/png') {
    assert.equal(response.status, status);
    return Buffer.from(await response.arrayBuffer()).toString('base64');
  }
  const result = await response.json();
  assert.equal(response.status, status, `${action}: ${JSON.stringify(result)}`);
  return result;
}

async function emulatorAuth(method, payload) {
  const response = await fetch(`${apiHost}/accounts:${method}?key=test`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, returnSecureToken: true }),
  });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result.error));
  return result;
}

const email = `review-${runId}@example.com`;
const password = randomUUID();
const account = await emulatorAuth('signUp', { email, password });
normal = account.idToken;
await call('batches', { token: '' }, 401);
await call('batches', { token: normal }, 403);
await getAuth().setCustomUserClaims(account.localId, { studioAdmin: true });
admin = (await emulatorAuth('signInWithPassword', { email, password })).idToken;

const batchId = `batch-${runId}`;
const submit = payload => call('/api/studio/dot/submit', { token: dot, payload }, 201);
const input = {
  sourceId: `photo-${runId}`, batchId, batchName: 'Synthetic test batch',
  caption: `Synthetic test photo ${runId}`, hashtags: ['#Forevergreen'],
  image, warnings: flags, platforms: ['instagram', 'youtube-community'],
};
const first = await submit(input);
assert.deepEqual(await call('/api/studio/dot/submit', { token: dot, payload: input }), { id: first.id, duplicate: true });
await call('/api/studio/dot/submit', { token: dot, payload: { ...input, sourceId: `duplicate-${runId}` } }, 409);
await call('batches', { token: dot }, 401);
const second = await submit({ ...input, sourceId: `other-${runId}`, caption: `Second photo ${runId}` });
const load = () => call('posts', { params: { batchId } });
let posts = await load();
assert.deepEqual(posts.map(post => post.id), [first.id, second.id]);
assert.deepEqual(posts[0].warnings, flags);
const asset = { id: first.id, version: '1' };
await call('image', { token: normal, params: asset }, 403);
assert.equal(await call('image', { params: asset }), image.base64);
const db = getFirestore();
const postDoc = await db.collection('studioPosts').doc(first.id).get();
const photoPath = postDoc.get('image.path');
const rawStorage = await fetch(`http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}/v0/b/${process.env.STUDIO_STORAGE_BUCKET}/o/${encodeURIComponent(photoPath)}?alt=media`);
assert.ok([401, 403].includes(rawStorage.status), 'Direct Storage reads are denied');
assert.equal((await getStorage().bucket().file(photoPath).getMetadata())[0].metadata?.firebaseStorageDownloadTokens, undefined);

const mutate = (id, version, operation, fields, status = 200) =>
  call('mutate', { payload: { id, version, operation, ...fields } }, status);
await mutate(second.id, 1, 'save', { caption: input.caption, hashtags: input.hashtags }, 409);
await mutate(second.id, 1, 'skip');
await mutate(second.id, 2, 'restore');
await mutate(first.id, 1, 'approve', { caption: input.caption, hashtags: input.hashtags });
await call('publish', { payload: { id: first.id, version: 1, platform: 'instagram' } }, 403);
assert.equal((await load())[0].publications['youtube-community'].state, 'manual-ready');
await call('manual-queue', {}, 404);

await mutate(first.id, 1, 'request', { kind: 'image', instructions: 'Adjust authorized branding', brandingAuthorized: true });
posts = await load();
assert.equal(posts[0].state, 'review');
assert.deepEqual(posts[0].publications, {});
await call('image', { params: asset }, 409);
const open = await call('/api/studio/dot/revisions', { token: dot });
const revision = open.items.find(item => item.postId === first.id);
assert.equal(revision.brandingAuthorized, true);
const [revisionPath, revisionQuery] = revision.imageUrl.split('?');
assert.equal(await call(revisionPath, { token: dot, params: new URLSearchParams(revisionQuery) }), image.base64);
const result = { requestId: revision.id, kind: 'image', image, warnings: flags };
await call('/api/studio/dot/resolve', { token: dot, payload: result });
await call('/api/studio/dot/resolve', { token: dot, payload: result });
await mutate(first.id, 2, 'approve', { caption: input.caption, hashtags: input.hashtags }, 409);

await mutate(second.id, 3, 'request', { kind: 'caption', instructions: '', brandingAuthorized: false });
const current = (await call('/api/studio/dot/revisions', { token: dot })).items.find(item => item.postId === second.id);
await call('/api/studio/dot/resolve', {
  token: dot, payload: { kind: 'caption', requestId: current.id, caption: `Revised caption ${runId}`, hashtags: [], warnings: flags },
});
posts = await load();
const batchPayload = { batchId, posts: posts.map(({ id, version }) => ({ id, version })) };
await call('approve-batch', { payload: { ...batchPayload, posts: [{ id: first.id, version: 2 }] } }, 409);
await call('approve-batch', { payload: batchPayload });
await mutate(first.id, 3, 'approve', { caption: input.caption, hashtags: input.hashtags, platforms: ['bluesky'] }, 400);
await mutate(first.id, 3, 'approve', { caption: input.caption, hashtags: input.hashtags, platforms: ['facebook'] });
assert.deepEqual((await load())[0].platforms, ['facebook']);
assert.equal((await load())[0].version, 4);
assert.deepEqual((await load())[0].publications, {});
await call('publish-now', { payload: { id: first.id, version: 3 } }, 403);
assert.ok((await db.collection('studioAudit').where('postId', '==', first.id).get()).size >= 5);
console.log('Studio emulator workflow passed.');

const realFetch = globalThis.fetch;
const expectedContent = `Revised caption ${runId}`;
const publishPayload = { id: second.id, version: 5, platform: 'instagram' };
let uploadCount = 0;
const attempts = [];
globalThis.fetch = async (resource, options) => {
  const url = new URL(resource);
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(resource, options);
  if (url.origin === 'https://test.supabase.co') {
    assert.equal(options.method, 'PUT');
    assert.equal(Buffer.from(options.body).toString('base64'), image.base64);
    uploadCount += 1;
    return new Response(null, { status: 200 });
  }
  assert.equal(url.origin, 'https://postonce.to');
  assert.equal(options.headers.Authorization, 'Bearer mock-postonce');
  if (url.pathname.endsWith('/media/uploads')) {
    return Response.json({ data: { media_id: 'media', upload: { signedUrl: 'https://test.supabase.co/mock' } } });
  }
  if (url.pathname.endsWith('/media/media')) {
    return Response.json({ data: { public_url: 'https://test.supabase.co/photo' } });
  }
  if (url.pathname.endsWith('/posts')) {
    attempts.push({ key: options.headers['Idempotency-Key'], body: options.body });
    const payload = JSON.parse(options.body);
    assert.equal(payload.content, expectedContent);
    assert.deepEqual(payload.targets, [{ account_id: 'mock-account' }]);
    if (attempts.length === 1) return new Response(null, { status: 504 });
    return Response.json({ data: { id: 'remote-post', targets: [{ account_id: 'mock-account', status: 'submitted' }] } });
  }
  assert.ok(url.pathname.endsWith('/posts/remote-post'));
  return Response.json({ data: { id: 'remote-post', targets: [{ account_id: 'mock-account', status: 'published' }] } });
};

try {
  process.env.STUDIO_POSTONCE_API_KEY = 'mock-postonce';
  process.env.STUDIO_POSTONCE_ACCOUNTS = JSON.stringify({ instagram: 'mock-account' });
  process.env.STUDIO_LIVE_PUBLISHING = 'true';
  const worker = randomUUID() + randomUUID();
  process.env.STUDIO_YOUTUBE_WORKER_TOKEN = worker;
  process.env.STUDIO_YOUTUBE_CHANNEL_HANDLE = '@Forevergreenapp';
  const postNow = { id: second.id, version: 5 };
  await call('publish-now', { token: normal, payload: postNow }, 403);
  await call('youtube-queue', { token: dot }, 401);
  await call('publish-now', { payload: { ...postNow, version: 4 } }, 409);
  assert.deepEqual(await call('publish-now', { payload: postNow }), { youtubeQueued: true, failed: ['instagram'] });
  assert.deepEqual(await call('publish-now', { payload: postNow }), { youtubeQueued: false, failed: [] });
  await call('publish-now', { payload: postNow }, 409);
  const queue = await call('youtube-queue', { token: worker });
  assert.ok(queue.items.some(item => item.id === second.id));
  const claim = { ...postNow, claimId: randomUUID() };
  await call('youtube-image', { token: worker, params: claim }, 409);
  const job = await call('youtube-claim', { token: worker, payload: claim });
  assert.equal(job.channel, '@Forevergreenapp');
  assert.equal(job.caption, expectedContent);
  await call('youtube-claim', { token: worker, payload: { ...claim, claimId: randomUUID() } }, 409);
  assert.equal(await call('youtube-image', { token: worker, params: claim }), image.base64);
  await call('youtube-complete', { token: worker, payload: { ...claim, url: 'https://example.com/post/invalid' } }, 400);
  const result = { ...claim, url: 'https://www.youtube.com/post/fixture-post' };
  await call('youtube-complete', { token: worker, payload: result });
  await call('youtube-complete', { token: worker, payload: result });
  assert.equal(uploadCount, 1);
  assert.ok(attempts[0].key);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal((await load())[1].publications.instagram.state, 'submitted');
  process.env.STUDIO_LIVE_PUBLISHING = 'false';
  await call('publish', { payload: { ...publishPayload, refresh: true } });
  const delivery = (await load())[1].publications;
  assert.equal(delivery.instagram.state, 'published');
  assert.equal(delivery['youtube-community'].state, 'published');
  const storedDay = (await db.collection('studioPosts').doc(second.id).get()).get('firstPublishedDay');
  const day = new Date(`${storedDay}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  const start = day.toISOString().slice(0, 10);
  const weekly = await call('weekly-activity', { params: { start } });
  assert.equal(weekly.length, 7);
  assert.ok(weekly.find(item => item.date === storedDay).count >= 1);
  assert.equal((await db.collection('studioPosts').doc(second.id).get()).get('firstPublishedDay'), storedDay);
  await call('weekly-activity', { token: normal, params: { start } }, 403);
  await call('weekly-activity', { params: { start: '2026-12-06' } }, 400);
  console.log('Studio mocked PostOnce retry and per-platform delivery passed.');
} finally {
  globalThis.fetch = realFetch;
  process.env.STUDIO_LIVE_PUBLISHING = 'false';
}

const runBatchId = `run-${runId}`;
const queuedPhotos = [];
for (let index = 0; index < 4; index++) {
  queuedPhotos.push(await submit({
    ...input,
    batchId: runBatchId,
    batchName: 'Publishing run fixture',
    platforms: ['youtube-community'],
    sourceId: `run-${runId}-${index}`,
    caption: `Run fixture ${runId} photo ${index + 1}`,
  }));
}
const checked = queuedPhotos.map(({ id }) => ({ id, version: 1 }));
await call('approve-batch', { payload: { batchId: runBatchId, posts: checked } });
const params = { batchId: runBatchId };
const nextPosts = await call('next-posts', { params });
assert.deepEqual(nextPosts.map(({ id, version }) => ({ id, version })), checked.slice(0, 3));
const runRequest = { batchId: runBatchId, runId: randomUUID(), posts: checked.slice(0, 3) };
await call('publish-next', { payload: runRequest }, 403);
process.env.STUDIO_LIVE_PUBLISHING = 'true';
await call('publish-next', { token: normal, payload: runRequest }, 403);
await call('publish-next', { payload: { ...runRequest, posts: checked.slice(1) } }, 409);
await call('publish-next', { payload: runRequest });
await call('publish-next', { payload: runRequest });
await call('publish-next', { payload: { ...runRequest, runId: randomUUID() } }, 409);
assert.deepEqual((await call('next-posts', { params })).map(({ id }) => id), [checked[3].id]);
const workerToken = process.env.STUDIO_YOUTUBE_WORKER_TOKEN;
const job = { ...checked[0], claimId: randomUUID() };
await call('youtube-claim', { token: workerToken, payload: job });
await call('youtube-complete', { token: workerToken, payload: { ...job, url: 'https://www.youtube.com/post/fixture-run' } });
const runLog = await call('publishing-runs', { params });
assert.equal(runLog.length, 1);
assert.equal(runLog[0].id, runRequest.runId);
assert.deepEqual(runLog[0].items.map(item => item.statuses['youtube-community']), [
  'published', 'browser-queued', 'browser-queued',
]);
process.env.STUDIO_LIVE_PUBLISHING = 'false';
console.log('Studio batch selection, duplicate run protection and publishing log passed.');

const croppedImage = {
  type: 'image/png',
  base64: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAQAAABeK7cBAAAADUlEQVR42mP4z8DwHwADAgH/4ncRmAAAAABJRU5ErkJggg==',
};
const cropInput = { id: first.id, version: 4, operation: 'crop', image: croppedImage };
const originalParams = { id: first.id, version: '5', original: 'true' };
await call('mutate', { token: normal, payload: cropInput }, 403);
await call('mutate', { payload: cropInput });
await call('mutate', { payload: cropInput }, 409);
const croppedPost = (await load())[0];
assert.equal(croppedPost.version, 5);
assert.equal(croppedPost.state, 'review');
assert.equal(croppedPost.hasCrop, true);
assert.deepEqual(croppedPost.warnings, flags);
assert.equal(await call('image', { params: { id: first.id, version: '5' } }), croppedImage.base64);
assert.equal(await call('image', { params: originalParams }), image.base64);
await call('image', { token: normal, params: originalParams }, 403);
await mutate(first.id, 5, 'restore-original');
assert.equal((await load())[0].hasCrop, false);
assert.equal(await call('image', { params: { id: first.id, version: '6' } }), image.base64);
await call('mutate', { payload: { ...cropInput, id: second.id, version: 5 } }, 409);
console.log('Studio crop authorization, review reset, original preservation, and restore passed.');

const folderNumber = 1176;
const folderName = '1176 Incredible Size Difference in Ocean Species';
const fixtures = process.env.STUDIO_TEST_1176_FIXTURES?.split(',') ?? [];
const bytes = fixtures.length === 2
  ? await Promise.all(fixtures.map(async file => Buffer.from(await (await import('node:fs/promises')).readFile(file, 'utf8'), 'base64')))
  : [Buffer.from(image.base64, 'base64'), Buffer.concat([Buffer.from(image.base64, 'base64'), Buffer.from([1])])];
const files = bytes.map((value, index) => ({
  id: `carousel-${runId}-${index}`, name: `slide-${index}`,
  size: String(value.length), mimeType: fixtures.length ? 'image/jpeg' : 'image/png',
}));
const priorFetch = globalThis.fetch;
process.env.STUDIO_LIVE_PUBLISHING = 'false';
process.env.STUDIO_OPENAI_API_KEY = 'mock-caption-key';
globalThis.fetch = async (resource, options) => {
  const url = new URL(resource);
  if (url.origin === 'https://oauth2.googleapis.com') return Response.json({ access_token: 'mock-drive-token' });
  if (url.origin === 'https://www.googleapis.com') {
    if (url.searchParams.has('alt')) {
      const index = files.findIndex(file => url.pathname.endsWith(file.id));
      assert.ok(index >= 0, 'Drive image must belong to the selected folder');
      return new Response(bytes[index]);
    }
    if (url.searchParams.get('fields')?.startsWith('id,driveId')) {
      return Response.json({ id: url.pathname.split('/').at(-1), driveId: 'mock-shared-drive', capabilities: { canListChildren: true } });
    }
    assert.equal(url.searchParams.get('corpora'), 'drive');
    assert.equal(url.searchParams.get('driveId'), 'mock-shared-drive');
    return Response.json({ files: url.searchParams.get('q')?.includes("'test-carousel-folder'")
      ? files : [{ id: 'test-carousel-folder', name: folderName, mimeType: 'application/vnd.google-apps.folder' }] });
  }
  if (url.origin === 'https://api.openai.com') {
    const input = JSON.parse(options.body);
    assert.equal(input.messages[1].content.filter(item => item.type === 'image_url').length, 2);
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      caption: 'One caption for the sunfish carousel.', hashtags: ['#Forevergreen'], cover: 1,
    }) } }] });
  }
  assert.match(url.hostname, /^(127\.0\.0\.1|localhost)$/, 'Carousel test never calls a live publishing service');
  return priorFetch(resource, options);
};
let carousel;
try {
  assert.deepEqual(await call('drive-folders'), [{ name: folderName, number: folderNumber }]);
  carousel = await call('import-folder', { payload: { number: folderNumber } }, 201);
  assert.deepEqual(await call('import-folder', { payload: { number: folderNumber } }), carousel);
  const readDay = () => call('daily', { params: { start: String(folderNumber) } });
  let day = await readDay();
  assert.equal(day.today.filter(post => post.folderNumber === folderNumber).length, 1);
  let draft = day.today.find(post => post.id === carousel.id);
  assert.deepEqual(draft.slideOrder, [1, 0]);
  assert.deepEqual(draft.xOrder, [1, 0]);
  const fields = { caption: draft.caption, hashtags: draft.hashtags, platforms: ['instagram'] };
  await mutate(draft.id, draft.version, 'approve', fields, 400);
  await mutate(draft.id, draft.version, 'slides', { order: [1, 0], x: [0, 1] });
  day = await readDay();
  draft = day.today.find(post => post.id === carousel.id);
  assert.deepEqual(draft.slideOrder, [1, 0]);
  assert.deepEqual(draft.xOrder, [0, 1]);
  const editedIndex = fixtures.length ? 0 : 1;
  await mutate(draft.id, draft.version, 'crop-slide', { slide: editedIndex, image });
  draft = (await readDay()).today.find(post => post.id === carousel.id);
  const storedCarousel = await db.collection('studioPosts').doc(draft.id).get();
  assert.deepEqual(draft.editedSlides, [editedIndex]);
  assert.equal(storedCarousel.get('allSlides')[editedIndex].type, 'image/png');
  assert.equal(storedCarousel.get('slides')[0].path, storedCarousel.get('allSlides')[1].path);
  await mutate(draft.id, draft.version, 'restore-slide', { slide: editedIndex });
  draft = (await readDay()).today.find(post => post.id === carousel.id);
  assert.deepEqual(draft.editedSlides, []);
  assert.deepEqual(draft.xOrder, [0, 1]);
  await mutate(draft.id, draft.version, 'approve', { ...fields, warningsChecked: true });
  day = await readDay();
  draft = day.today.find(post => post.id === carousel.id);
  await call('publish-day', { payload: { posts: [{ id: draft.id, version: draft.version }] } }, 403);
  await mutate(draft.id, draft.version, 'skip', {});
  assert.ok(!(await readDay()).today.some(post => post.id === carousel.id));
  assert.equal((await call('import-folder', { payload: { number: folderNumber } })).used, true);
  console.log('Studio folder 1176 integration passed with publishing disabled.');
} finally {
  globalThis.fetch = priorFetch;
  if (carousel) {
    await db.collection('studioPosts').doc(carousel.id).delete();
    const mappings = await db.collection('studioDriveFiles').where('postId', '==', carousel.id).get();
    await Promise.all(mappings.docs.map(doc => doc.ref.delete()));
  }
}
