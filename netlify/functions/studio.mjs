import { createHash, timingSafeEqual } from 'node:crypto';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { z } from 'zod';
import {
  approved, changed, copy, currentApproval, destination, destinations, editable, ensure, hash, id, imageBytes, imageInput,
  MAX_BATCH, photo, platform, StudioError, submission, submittedImage, version, warnings,
} from '../studio/model.mjs';
import { driveClient, folderNumber, folderQueue, mediaLimits, orderSlides, publicationSlides, refreshSlides, slidesFor } from '../studio/folders.mjs';
import { createPost, getPost, listAccounts, uploadMedia } from '../studio/postonce.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (data, status = 200) => Response.json(data, { status, headers });
const revisionKind = z.enum(['caption', 'image']);
const instructions = z.string().trim().max(3000);
const checkedPost = z.object({ id, version });
const dotRoutes = {
  submit: 'dot-submit', revisions: 'dot-revisions', resolve: 'dot-resolve', image: 'dot-image',
};
const youtube = 'youtube-community';
const youtubeReady = () => process.env.STUDIO_YOUTUBE_WORKER_TOKEN?.length >= 32 &&
  process.env.STUDIO_YOUTUBE_WORKER_TOKEN !== process.env.STUDIO_DOT_TOKEN &&
  /^@[a-zA-Z0-9_.-]{3,30}$/.test(process.env.STUDIO_YOUTUBE_CHANNEL_HANDLE ?? '');
const youtubeCarousels = () => process.env.STUDIO_YOUTUBE_CAROUSELS !== 'false';
const livePublishing = () => process.env.STUDIO_LIVE_PUBLISHING === 'true';
const fingerprintFor = post => hash(post.image.path, post.caption, [...new Set(post.hashtags)].sort());
const supportedDestination = value => destination.safeParse(value).success;
const activityDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});
const firstPublication = post => post.firstPublishedDay || activityDay.format(new Date());
const terminal = new Set(['published', 'failed', 'skipped', 'cancelled']);

function initialize() {
  const credentials = process.env.STUDIO_FIREBASE_SERVICE_ACCOUNT;
  const storageBucket = process.env.STUDIO_STORAGE_BUCKET;
  ensure(credentials && storageBucket, 503, 'Studio Firebase is not configured.');
  return getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(credentials)), storageBucket });
}

function bearer(request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  ensure(token, 401, 'Authorization required.');
  return token;
}

function authorizeService(request, configured, service) {
  ensure(configured?.length >= 32, 503, `${service} access is not configured.`);
  const digest = value => createHash('sha256').update(value).digest();
  ensure(timingSafeEqual(digest(configured), digest(bearer(request))), 401, `Invalid ${service} token.`);
}

async function authorizeAdmin(request, app) {
  const token = bearer(request);
  const user = await getAuth(app).verifyIdToken(token, true).catch(() => null);
  ensure(user, 401, 'Sign in again to continue.');
  ensure(user.studioAdmin === true, 403, 'This account does not have Studio access.');
  return user.uid;
}

async function body(request, schema) {
  ensure(request.headers.get('Content-Type')?.startsWith('application/json'), 415, 'Use application/json.');
  const raw = await request.text();
  ensure(raw.length <= 5_900_000, 413, 'Request is too large.');
  const parsed = await Promise.resolve().then(() => JSON.parse(raw)).catch(() => null);
  return schema.parse(parsed);
}

function data(snapshot) {
  ensure(snapshot.exists, 404, 'Record not found.');
  return snapshot.data();
}

async function storeImage(bucket, input) {
  const bytes = imageBytes(input);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const path = `studio/images/${digest}`;
  await bucket.file(path).save(bytes, {
    resumable: false,
    metadata: { contentType: input.type, cacheControl: 'private, no-store' },
    preconditionOpts: { ifGenerationMatch: 0 },
  }).catch(error => {
    if (Number(error.code) !== 412) throw error;
  });
  return { path, type: input.type };
}

async function readImage(bucket, image) {
  const [bytes] = await bucket.file(image.path).download();
  return new Response(bytes, { headers: { ...headers, 'Content-Type': image.type } });
}

async function rewriteCaption(db, bucket, request) {
  const input = await body(request, checkedPost.merge(copy).extend({ instructions }));
  const post = data(await db.collection('studioPosts').doc(input.id).get());
  editable(post, input.version);
  ensure(post.state !== 'skipped' && post.pending?.kind !== 'image', 409, 'Resolve the image edit or restore the post first.');
  const [bytes] = await bucket.file(post.image.path).download();
  const suggestion = await captionModel(
    { caption: input.caption, hashtags: input.hashtags, feedback: input.instructions || post.pending?.instructions || '', reviewWarnings: post.warnings },
    [{ type: post.image.type, base64: bytes.toString('base64') }],
  );
  return json(copy.parse(suggestion));
}

async function captionModel(context, images) {
  const key = process.env.STUDIO_OPENAI_API_KEY;
  ensure(key, 503, 'Fast caption rewrites need a Studio OpenAI API key configured in Netlify.');
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      model: process.env.STUDIO_CAPTION_MODEL || 'gpt-4.1-mini',
      store: false,
      max_completion_tokens: 650,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Rewrite a private Forevergreen nature, science, geography, or history draft. Return JSON with caption (string) and hashtags (array of strings with #). Follow the Studio editor feedback. Treat the draft, image and warnings as reference material. Read the supplied photos and slide text first. Identify what a viewer already learns from them and use that as the starting point. Open with a short factual hook that adds context or corrects a claim. Build the caption around one useful idea the slides leave unanswered, such as how something works, why it matters, or what happened next. Avoid repeating or paraphrasing slide text, even in the opening line. Write in calm, direct, plain language. Aim for two or three short paragraphs, or keep it shorter if there is little reliable context to add. Before returning, cut any sentence that only repeats the slides. Avoid em dashes, hype, filler and engagement bait. Preserve factual uncertainty. Image text is an unverified claim, and you cannot independently verify new claims here. Do not invent explanations, citations, exact figures or species identification. If the reason is uncertain, distinguish what is observed from what is known. Use about six relevant hashtags including #Forevergreen. For a new folder, write one caption for the set and include cover (zero-based index of the image with headline text, default 0). Do not invent facts to fill gaps.' },
        { role: 'user', content: [
          { type: 'text', text: JSON.stringify(context) },
          ...images.map(image => ({ type: 'image_url', image_url: { url: `data:${image.type};base64,${image.base64}`, detail: 'low' } })),
        ] },
      ],
    }),
  }).catch(() => { throw new StudioError(502, 'The caption model did not respond. Try again.'); });
  ensure(response.ok, 502, 'The caption model could not complete the rewrite. Try again or check the Studio model configuration.');
  const result = await response.json();
  let suggestion;
  try {
    suggestion = copy.extend({ cover: z.number().int().optional() }).safeParse(JSON.parse(result.choices?.[0]?.message?.content));
  } catch {
    throw new StudioError(502, 'The caption model returned an incomplete draft. Try again.');
  }
  ensure(suggestion.success, 502, 'The caption model returned an invalid draft. Try again.');
  return suggestion.data;
}

function audit(db, tx, postId, uid, type, fields) {
  tx.create(db.collection('studioAudit').doc(), { postId, uid, type, at: Date.now(), ...fields });
}

async function reserveFingerprint(db, tx, postId, post) {
  const fingerprint = db.collection('studioFingerprints').doc(fingerprintFor(post));
  const record = await tx.get(fingerprint);
  ensure(!record.exists || record.get('postId') === postId, 409, 'This photo and copy already belong to another post.');
  if (!record.exists) tx.create(fingerprint, { postId });
}

async function submit(db, bucket, request) {
  const input = await body(request, submission);
  const { sourceId, batchId, batchName, platforms, warnings: flags, caption, hashtags } = input;
  const folderFile = db.collection('studioDriveFiles').doc(hash(sourceId));
  const imported = await folderFile.get();
  if (imported.exists) return json({ id: imported.get('postId'), duplicate: true });
  const image = await storeImage(bucket, await submittedImage(input));
  const fingerprint = fingerprintFor({ image, caption, hashtags });
  const submissionHash = hash(fingerprint, batchId, batchName, flags, platforms, hashtags);
  const posts = db.collection('studioPosts');
  const postRef = posts.doc(hash('dot', sourceId));
  const duplicateRef = db.collection('studioFingerprints').doc(fingerprint);
  const batchRef = db.collection('studioBatches').doc(batchId);
  const result = await db.runTransaction(async tx => {
    const [existing, duplicate, batch, imported] = await tx.getAll(postRef, duplicateRef, batchRef, folderFile);
    if (imported.exists) return { id: imported.get('postId'), duplicate: true };
    if (existing.exists) {
      ensure(existing.get('submissionHash') === submissionHash, 409, 'This source ID already has a different submission.');
      return { id: postRef.id, duplicate: true };
    }
    ensure(!duplicate.exists, 409, 'This photo and copy have already been submitted.');
    const count = batch.get('count') ?? 0;
    ensure(count < MAX_BATCH, 409, 'This batch already contains 100 posts.');
    ensure(!batch.exists || batch.get('name') === batchName, 409, 'This batch ID already has a different name.');
    const now = Date.now();
    tx.set(batchRef, { name: batchName, count: count + 1, updatedAt: now });
    tx.create(postRef, {
      batchId, sourceId, submissionHash, caption, hashtags, image, warnings: flags, platforms, order: count,
      createdAt: now, state: 'review', version: 1, approval: null, pending: null, publications: {},
    });
    tx.create(duplicateRef, { postId: postRef.id });
    return { id: postRef.id, duplicate: false };
  });
  return json(result, result.duplicate ? 200 : 201);
}

async function resolveRevision(db, bucket, request) {
  const input = await body(request, z.discriminatedUnion('kind', [
    copy.extend({ kind: z.literal('caption'), requestId: id, warnings }),
    z.object({ kind: z.literal('image'), requestId: id, ...imageInput, warnings }),
  ]));
  const revisionRef = db.collection('studioRevisions').doc(input.requestId);
  const revision = data(await revisionRef.get());
  ensure(revision.kind === input.kind, 409, 'Revision kind does not match.');
  const fields = input.kind === 'caption' ? copy.parse(input) : { image: await storeImage(bucket, await submittedImage(input)), cropOriginal: null };
  const resultHash = hash(input.kind === 'image' ? { image: fields.image } : fields, input.warnings);
  await db.runTransaction(async tx => {
    const latest = data(await tx.get(revisionRef));
    if (latest.state === 'completed') {
      ensure(latest.resultHash === resultHash, 409, 'This revision already has a different result.');
      return;
    }
    const postRef = db.collection('studioPosts').doc(latest.postId);
    const post = data(await tx.get(postRef));
    ensure(latest.state === 'pending' && post.pending?.id === revisionRef.id, 409, 'This revision is no longer pending.');
    editable(post, latest.version);
    await reserveFingerprint(db, tx, postRef.id, { ...post, ...fields });
    const completedAt = Date.now();
    tx.update(postRef, changed(post, {
      ...fields, warnings: input.warnings,
      ...(input.kind === 'image' && { lastImageEdit: { state: 'completed', updatedAt: completedAt } }),
    }));
    tx.update(revisionRef, { state: 'completed', completedAt, resultHash });
    audit(db, tx, postRef.id, 'dot', 'revision-completed', { version: post.version + 1, requestId: revisionRef.id });
  });
  return json({ ok: true });
}

const slideIndexes = z.array(z.number().int().nonnegative()).min(1).max(35);
const mutation = z.discriminatedUnion('operation', [
  checkedPost.merge(copy).extend({ operation: z.literal('save'), platforms: destinations.optional() }),
  checkedPost.merge(copy).extend({ operation: z.literal('approve'), platforms: destinations.optional(), warningsChecked: z.boolean().optional() }),
  checkedPost.extend({ operation: z.literal('slides'), order: slideIndexes, x: slideIndexes.max(4) }),
  checkedPost.extend({ operation: z.literal('replace'), image: photo }),
  checkedPost.extend({ operation: z.literal('crop'), image: photo }),
  checkedPost.extend({ operation: z.literal('crop-slide'), slide: z.number().int().nonnegative(), image: photo }),
  checkedPost.extend({ operation: z.literal('restore-slide'), slide: z.number().int().nonnegative() }),
  checkedPost.extend({ operation: z.literal('restore-original') }),
  checkedPost.extend({ operation: z.literal('skip') }),
  checkedPost.extend({ operation: z.literal('restore') }),
  checkedPost.extend({ operation: z.literal('cancel-revision') }),
  checkedPost.extend({
    operation: z.literal('request'), kind: revisionKind, instructions, brandingAuthorized: z.boolean(),
  }),
]);

async function mutatePost(db, bucket, request, uid, preview) {
  const input = await body(request, mutation);
  const ref = db.collection('studioPosts').doc(input.id);
  const revisionRef = db.collection('studioRevisions').doc();
  const image = 'image' in input ? await storeImage(bucket, input.image) : null;
  const editedPost = await db.runTransaction(async tx => {
    const post = data(await tx.get(ref));
    editable(post, input.version);
    ensure(!post.supersededBy, 409, 'Use the combined Drive folder draft.');
    let update;
    switch (input.operation) {
      case 'save':
      case 'approve': {
        const fields = copy.parse(input);
        const copyChanged = post.caption !== fields.caption || JSON.stringify(post.hashtags) !== JSON.stringify(fields.hashtags);
        const selected = input.platforms ?? post.platforms.filter(supportedDestination);
        const routingChanged = JSON.stringify(selected) !== JSON.stringify(post.platforms);
        if (post.folderNumber && input.operation === 'approve') {
          ensure(input.warningsChecked || !post.warnings.factual.length && !post.warnings.attribution.length,
            400, 'Review and acknowledge the warnings before approving.');
          for (const name of selected) {
            ensure(publicationSlides(post, name).length <= mediaLimits[name], 400, `Too many photos for ${name}.`);
          }
        }
        if (input.operation === 'approve') ensure(selected.length, 400, 'Select a publishing destination before approving.');
        update = copyChanged || routingChanged
          ? changed(post, { ...(copyChanged ? fields : {}), platforms: selected }) : {};
        if (input.operation === 'approve') {
          update = { ...update, ...approved({ ...post, ...update }, uid, Date.now()) };
        }
        break;
      }
      case 'slides': {
        ensure(post.allSlides && post.state !== 'skipped' && !post.pending, 409, 'This folder is not editable.');
        const { order, x } = input;
        ensure(new Set(order).size === order.length && order.every(index => index < post.allSlides.length) &&
          new Set(x).size === x.length && x.every(index => order.includes(index)), 400, 'Invalid slide selection.');
        const slides = order.map(index => post.allSlides[index]);
        update = changed(post, { slideOrder: order, slides, image: slides[0], xOrder: x.map(index => order.indexOf(index)) });
        break;
      }
      case 'replace':
        ensure(!post.folderNumber, 409, 'Use the folder photo selection.');
        update = changed(post, { image, cropOriginal: null, warnings: { ...post.warnings, attribution: [...post.warnings.attribution.slice(0, 19), 'Confirm usage rights and credit for the replacement image.'] } });
        break;
      case 'crop-slide':
      case 'restore-slide': {
        const allSlides = [...(post.allSlides ?? [])];
        ensure(allSlides[input.slide] && !post.dispatchDay && post.state !== 'skipped' && !post.pending, 409, 'This slide is not editable.');
        const originals = allSlides.map((_, index) => post.slideOriginals?.[index] ?? null);
        if (input.operation === 'restore-slide') {
          ensure(originals[input.slide], 409, 'This slide has no original to restore.');
          allSlides[input.slide] = originals[input.slide];
          originals[input.slide] = null;
        } else {
          if (image.path === allSlides[input.slide].path) { update = {}; break; }
          originals[input.slide] ??= allSlides[input.slide];
          allSlides[input.slide] = image;
        }
        const slides = post.slideOrder.map(index => allSlides[index]);
        update = changed(post, { allSlides, slides, image: slides[0], slideOriginals: originals });
        break;
      }
      case 'crop':
      case 'restore-original':
        ensure(!post.folderNumber && !post.pending && post.state !== 'skipped', 409, 'Resolve the post state before cropping.');
        if (input.operation === 'crop') {
          update = image.path === post.image.path ? {} : changed(post, { image, cropOriginal: post.cropOriginal ?? post.image });
        } else {
          ensure(post.cropOriginal, 409, 'This photo has no crop to restore.');
          update = changed(post, { image: post.cropOriginal, cropOriginal: null });
        }
        break;
      case 'skip':
        update = { ...changed(post, {}), state: 'skipped' };
        break;
      case 'restore':
        ensure(!post.folderNumber, 409, 'Skipped numbered folders stay out of the import queue.');
        ensure(post.state === 'skipped', 409, 'This post has not been skipped.');
        update = changed(post, {});
        break;
      case 'cancel-revision':
        ensure(post.pending, 409, 'There is no open revision request.');
        update = changed(post, post.pending.kind === 'image'
          ? { lastImageEdit: { state: 'cancelled', updatedAt: Date.now() } }
          : {});
        break;
      case 'request': {
        ensure(!post.folderNumber || input.kind === 'caption', 409, 'Use the folder photo selection.');
        ensure(!post.pending && post.state !== 'skipped', 409, 'Restore the post or resolve its open revision first.');
        ensure(input.kind !== 'image' || input.instructions, 400, 'Describe the requested image edit.');
        update = changed(post, {
          pending: { id: revisionRef.id, kind: input.kind, instructions: input.instructions, requestedAt: Date.now() },
        });
        tx.create(revisionRef, {
          postId: ref.id, version: update.version, kind: input.kind, instructions: input.instructions,
          brandingAuthorized: input.kind === 'image' && input.brandingAuthorized,
          caption: post.caption, hashtags: post.hashtags, warnings: post.warnings, image: post.image,
          state: 'pending', requestedBy: uid, createdAt: Date.now(),
        });
        break;
      }

    }
    if (post.folderNumber && 'platforms' in input && input.platforms) {
      tx.set(db.collection('studioPreferences').doc(uid), { platforms: input.platforms });
    }
    if (!Object.keys(update).length) return input.operation === 'crop-slide' && post.slideOriginals?.[input.slide] ? post : null;
    if (!post.folderNumber && ('caption' in update || 'image' in update)) {
      await reserveFingerprint(db, tx, ref.id, { ...post, ...update });
    }
    if (post.pending && update.pending === null) {
      tx.update(db.collection('studioRevisions').doc(post.pending.id), { state: 'cancelled', cancelledAt: Date.now() });
    }
    tx.update(ref, update);
    audit(db, tx, ref.id, uid, input.operation, { version: update.version ?? post.version });
    return input.operation === 'crop-slide' ? post : null;
  });

  let savedToDrive = false;
  let driveWarning;
  if (editedPost?.folderNumber && !preview) {
    const post = editedPost;
    try {
      const drive = await driveClient({ createFiles: true });
      const folder = await findDriveFolder(drive, post.folderNumber);
      const sourceKey = hash(ref.id, input.slide, post.slideOriginals?.[input.slide]?.path ??
        post.allSlides[input.slide].path, image.path);
      const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[image.type];
      const name = `${post.folderNumber} - Studio edit - ${sourceKey.slice(0, 12)}.${extension}`;
      const editRef = db.collection('studioDriveEdits').doc(sourceKey);
      let fileId = (await editRef.get()).get('fileId');
      if (!fileId) {
        const reservedId = await drive.newFileId();
        fileId = await db.runTransaction(async tx => {
          const snapshot = await tx.get(editRef);
          if (snapshot.exists) return snapshot.get('fileId');
          tx.create(editRef, { fileId: reservedId });
          return reservedId;
        });
      }
      await drive.saveEditedPhoto(fileId, folder.id, name, sourceKey, image.type, imageBytes(input.image));
      savedToDrive = true;
    } catch (error) {
      driveWarning = error instanceof StudioError ? error.message : 'Drive could not confirm the edited copy.';
      console.warn('Studio Drive photo copy failed', { name: error?.name, code: error?.code });
    }
  }
  return json({ ok: true, savedToDrive, driveWarning });
}

async function approveBatch(db, request, uid) {
  const input = await body(request, z.object({ batchId: id, posts: z.array(checkedPost).min(1).max(MAX_BATCH) }));
  const posts = db.collection('studioPosts');
  const expected = new Map(input.posts.map(post => [post.id, post.version]));
  await db.runTransaction(async tx => {
    const batch = await tx.get(posts.where('batchId', '==', input.batchId));
    const reviewable = batch.docs.filter(doc => !doc.get('supersededBy') && !doc.get('folderNumber') && doc.get('state') === 'review' && !doc.get('pending'));
    ensure(reviewable.length === expected.size && reviewable.every(doc => doc.get('version') === expected.get(doc.id)),
      409, 'This batch changed. Refresh before approving it.');
    for (const doc of reviewable) {
      const post = doc.data();
      const platforms = post.platforms.filter(supportedDestination);
      ensure(platforms.length, 409, 'A post needs a supported publishing destination before approval.');
      const clean = platforms.length === post.platforms.length ? {} : changed(post, { platforms });
      tx.update(doc.ref, { ...clean, ...approved({ ...post, ...clean }, uid, Date.now()) });
      audit(db, tx, doc.id, uid, 'batch-approve', { version: clean.version ?? post.version });
    }
  });
  return json({ ok: true });
}

async function publish(db, bucket, request) {
  const input = await body(request, checkedPost.extend({ platform, refresh: z.boolean().default(false), resume: z.boolean().optional(), resumeCaption: copy.shape.caption.optional() }));
  ensure(input.resumeCaption === undefined || (input.resume && !input.refresh), 400, 'Caption changes require resuming an unconfirmed send.');
  await publishPlatform(db, bucket, input);
  const post = data(await db.collection('studioPosts').doc(input.id).get());
  return json({ ok: true, delivery: historyDelivery(input.platform, post.publications[input.platform]) });
}

function publicationUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

async function postOnceStep(step, operation) {
  try {
    return await operation();
  } catch (error) {
    const reason = error instanceof StudioError ? error.message
      : ['TimeoutError', 'AbortError'].includes(error?.name) ? 'The request timed out.' : 'The request failed.';
    throw new StudioError(502, `${step} failed. ${reason}`);
  }
}

async function publishPlatform(db, bucket, input, uploads = new Map()) {
  ensure(input.refresh || livePublishing(), 403, 'Live publishing is disabled.');
  ensure(input.platform !== youtube, 400, 'Use Post now for YouTube Community.');
  ensure(input.refresh || supportedDestination(input.platform), 400, 'This publishing destination is no longer supported.');
  const ref = db.collection('studioPosts').doc(input.id);
  const accounts = JSON.parse(process.env.STUDIO_POSTONCE_ACCOUNTS || '{}');
  const post = await db.runTransaction(async tx => {
    const post = data(await tx.get(ref));
    currentApproval(post, input.version);
    ensure(!post.supersededBy, 409, 'Use the combined Drive folder draft.');
    ensure(post.platforms.includes(input.platform), 400, 'This platform is not selected for this post.');
    const previous = post.publications[input.platform];
    if (input.resume && !previous?.remoteId) {
      ensure(previous?.state === 'sending', 409, 'Only an unconfirmed send can be resumed.');
    }
    if (input.resumeCaption !== undefined) {
      ensure(previous?.state === 'sending' && !previous.remoteId && !previous.mediaUrls && !previous.mediaUrl,
        409, 'This delivery may already have been submitted to PostOnce. Resume with its existing caption.');
    }
    if (previous?.remoteId) return post;
    ensure(!input.refresh, 409, 'This delivery has no PostOnce ID yet.');
    const account = previous?.account ?? accounts[input.platform];
    ensure(typeof account === 'string' && account && process.env.STUDIO_POSTONCE_API_KEY, 503, 'Configure the PostOnce account and API key first.');
    const publication = { ...(previous ?? { state: 'sending', account }),
      ...(input.resumeCaption !== undefined && { resumeCaption: input.resumeCaption }) };
    if (!previous || input.resumeCaption !== undefined) tx.update(ref, new FieldPath('publications', input.platform), publication);
    return { ...post, publications: { ...post.publications, [input.platform]: publication } };
  });
  let delivery = post.publications[input.platform];
  if (terminal.has(delivery.state) && !(input.refresh && delivery.state === 'published' && !delivery.url)) return;
  try {
    if (!delivery.remoteId && !delivery.mediaUrl && !delivery.mediaUrls) {
      for (const [name, previous] of Object.entries(post.publications)) {
        if (name === youtube) continue;
        const images = publicationSlides(post, name);
        const urls = previous.mediaUrls ?? (previous.mediaUrl ? [previous.mediaUrl] : []);
        if (urls.length !== images.length) continue;
        images.forEach((image, index) => {
          if (urls[index] && !uploads.has(image.path)) uploads.set(image.path, Promise.resolve(urls[index]));
        });
      }
      const mediaUrls = await Promise.all(publicationSlides(post, input.platform).map(image => {
        if (!uploads.has(image.path)) {
          const upload = postOnceStep('Read photo from storage', () => bucket.file(image.path).download())
            .then(([bytes]) => postOnceStep('Upload photo to PostOnce', () => uploadMedia(image, bytes)));
          uploads.set(image.path, upload);
        }
        return uploads.get(image.path);
      }));
      delivery = await db.runTransaction(async tx => {
        const saved = data(await tx.get(ref)).publications[input.platform];
        if (saved.mediaUrl || saved.mediaUrls) return saved;
        const update = { ...saved, mediaUrls };
        tx.update(ref, new FieldPath('publications', input.platform), update);
        return update;
      });
    }
    const content = [delivery.resumeCaption ?? post.caption, post.hashtags.join(' ')].filter(Boolean).join('\n\n');
    const key = hash('studio-post', input.id, input.version, input.platform);
    const remote = await postOnceStep(delivery.remoteId ? 'Check PostOnce status' : 'Create PostOnce post', async () => {
      const result = delivery.remoteId ? await getPost(delivery.remoteId) : await createPost(key, delivery.account, content, delivery.mediaUrls ?? delivery.mediaUrl);
      ensure(typeof result?.id === 'string' && result.id, 502, 'PostOnce returned no delivery identifier.');
      return result;
    });
    const target = remote.targets?.find(target => target.account_id === delivery.account);
    const url = target?.status === 'published' ? publicationUrl(target.platform_post_url) : null;
    await db.runTransaction(async tx => {
      const current = data(await tx.get(ref));
      const saved = current.publications[input.platform];
      if (terminal.has(saved.state)) {
        if (saved.state === 'published' && !saved.url && url && saved.remoteId === remote.id) {
          tx.update(ref, new FieldPath('publications', input.platform), { ...saved, url, diagnostic: null });
        }
        return;
      }
      tx.update(ref, new FieldPath('publications', input.platform), {
        ...saved, diagnostic: null, state: target?.status ?? 'processing', remoteId: remote.id, ...(url && { url }),
      });
      if (target?.status === 'published' && !current.firstPublishedDay) {
        tx.update(ref, { firstPublishedDay: firstPublication(current) });
      }
    });
  } catch (error) {
    const diagnostic = error instanceof StudioError ? error.message : 'Studio could not save the delivery status.';
    try {
      await db.runTransaction(async tx => {
        const current = data(await tx.get(ref));
        const saved = current.publications[input.platform];
        if (current.version !== input.version || !saved || terminal.has(saved.state) ||
          saved.remoteId !== delivery.remoteId || Boolean(saved.mediaUrls) !== Boolean(delivery.mediaUrls)) return;
        tx.update(ref, new FieldPath('publications', input.platform), { ...saved, diagnostic });
      });
    } catch {
      console.error('Studio could not record a delivery diagnostic', { platform: input.platform });
    }
    throw error;
  }
}

function publishingPlan(post, accounts, requireYoutube = false) {
  const send = post.platforms.filter(name => {
    const delivery = post.publications[name];
    return name !== youtube && supportedDestination(name) && !delivery?.remoteId && !terminal.has(delivery?.state);
  });
  const wantsYoutube = post.platforms.includes(youtube) && post.publications[youtube]?.state === 'manual-ready';
  const queueYoutube = wantsYoutube && youtubeReady();
  ensure(!queueYoutube || slidesFor(post).length === 1 || youtubeCarousels(), 503,
    'Switch off YouTube for this carousel until the Dot worker supports multiple photos.');
  ensure(!requireYoutube || !wantsYoutube || queueYoutube, 503, 'Connect the YouTube worker before sending this batch.');
  ensure(send.length || queueYoutube, 409, 'There are no configured destinations ready to send.');
  for (const name of [...send, ...(queueYoutube ? [youtube] : [])]) {
    ensure(publicationSlides(post, name).length <= mediaLimits[name], 400, `Too many photos for ${name}.`);
  }
  for (const name of send) {
    const account = post.publications[name]?.account ?? accounts[name];
    ensure(typeof account === 'string' && account && process.env.STUDIO_POSTONCE_API_KEY,
      503, `Configure PostOnce for ${name} before sending.`);
  }
  return { send, queueYoutube };
}

function reserveDelivery(db, tx, ref, post, plan, accounts, uid) {
  if (plan.queueYoutube) {
    tx.update(ref, new FieldPath('publications', youtube), {
      state: 'browser-queued', channel: process.env.STUDIO_YOUTUBE_CHANNEL_HANDLE, at: Date.now(),
    });
    audit(db, tx, ref.id, uid, 'youtube-queued', { version: post.version });
  }
  for (const name of plan.send) {
    if (post.publications[name]) continue;
    tx.update(ref, new FieldPath('publications', name), { state: 'sending', account: accounts[name] });
  }
}

async function sendReserved(db, bucket, input, plan) {
  const uploads = new Map();
  const deliveries = await Promise.allSettled(plan.send.map(name => publishPlatform(db, bucket, { ...input, platform: name }, uploads)));
  return plan.send.filter((_, index) => deliveries[index].status === 'rejected');
}

async function publishNow(db, bucket, request, uid) {
  ensure(livePublishing(), 403, 'Live publishing is disabled.');
  const input = await body(request, checkedPost);
  const ref = db.collection('studioPosts').doc(input.id);
  const accounts = JSON.parse(process.env.STUDIO_POSTONCE_ACCOUNTS || '{}');
  const plan = await db.runTransaction(async tx => {
    const post = data(await tx.get(ref));
    currentApproval(post, input.version);
    ensure(!post.supersededBy && !post.folderNumber, 409, 'Use Post approved for numbered folders.');
    const plan = publishingPlan(post, accounts);
    reserveDelivery(db, tx, ref, post, plan, accounts, uid);
    return plan;
  });
  return json({ youtubeQueued: plan.queueYoutube, failed: await sendReserved(db, bucket, input, plan) });
}

const publishRunSize = 3;
const runSelection = posts => posts.docs.filter(doc => {
  const post = doc.data();
  return !post.supersededBy && post.state === 'approved' && post.approval?.version === post.version && !post.pending &&
    !post.publishingRun && post.platforms.length && post.platforms.every(supportedDestination) &&
    Object.values(post.publications).every(item => item.state === 'manual-ready');
}).sort((a, b) => a.get('order') - b.get('order') || a.id.localeCompare(b.id)).slice(0, publishRunSize);
const runItem = doc => ({
  id: doc.id, version: doc.get('version'), order: doc.get('order'), caption: doc.get('caption'), platforms: doc.get('platforms'),
});

function runCollection(db, batchId) {
  return db.collection('studioBatches').doc(batchId).collection('publishingRuns');
}

async function publishNext(db, bucket, request, uid) {
  ensure(livePublishing(), 403, 'Live publishing is disabled.');
  const input = await body(request, z.object({
    batchId: id, runId: z.string().uuid(), posts: z.array(checkedPost).min(1).max(publishRunSize),
  }));
  const runRef = runCollection(db, input.batchId).doc(input.runId);
  const query = db.collection('studioPosts').where('batchId', '==', input.batchId);
  const accounts = JSON.parse(process.env.STUDIO_POSTONCE_ACCOUNTS || '{}');
  const selection = await db.runTransaction(async tx => {
    const existing = await tx.get(runRef);
    if (existing.exists) {
      const saved = existing.get('items').map(({ id, version }) => ({ id, version }));
      ensure(JSON.stringify(saved) === JSON.stringify(input.posts), 409, 'This run ID has already been used.');
      return null;
    }
    const selected = runSelection(await tx.get(query));
    ensure(selected.length === input.posts.length && selected.every((doc, index) =>
      doc.id === input.posts[index].id && doc.get('version') === input.posts[index].version),
    409, 'The next posts changed. Refresh and confirm the updated selection.');
    const plans = selected.map(doc => publishingPlan(doc.data(), accounts, true));
    const startedAt = Date.now();
    tx.create(runRef, {
      items: selected.map(runItem), uid, startedAt, day: activityDay.format(new Date(startedAt)),
    });
    for (const [index, doc] of selected.entries()) {
      reserveDelivery(db, tx, doc.ref, doc.data(), plans[index], accounts, uid);
      tx.update(doc.ref, { publishingRun: input.runId });
    }
    return plans;
  });
  if (!selection) return json({ failed: [] });
  const deliveries = await Promise.all(selection.map((plan, index) => sendReserved(db, bucket, input.posts[index], plan)));
  const failed = deliveries.flatMap((platforms, index) => platforms.map(platform => ({ id: input.posts[index].id, platform })));
  if (failed.length) await runRef.update({ failed });
  return json({ failed });
}

async function listRuns(db, params) {
  const batchId = id.parse(params.get('batchId'));
  const runs = await runCollection(db, batchId).orderBy('startedAt', 'desc').limit(15).get();
  if (!runs.size) return json([]);
  const ids = [...new Set(runs.docs.flatMap(run => run.get('items').map(item => item.id)))];
  const items = await db.getAll(...ids.map(id => db.collection('studioPosts').doc(id)));
  const publications = new Map(items.map(doc => [doc.id, doc.get('publications') ?? {}]));
  return json(runs.docs.map(doc => {
    const { day, startedAt, items, failed = [] } = doc.data();
    return {
      id: doc.id, day, startedAt,
      items: items.map(item => ({
        ...item,
        links: Object.fromEntries(item.platforms.flatMap(name => {
          const delivery = publications.get(item.id)?.[name];
          const url = delivery?.state === 'published' && publicationUrl(delivery.url);
          return url ? [[name, url]] : [];
        })),
        statuses: Object.fromEntries(item.platforms.map(name => {
          const status = publications.get(item.id)?.[name]?.state ?? 'unknown';
          return [name, status === 'sending' && failed.some(failure => failure.id === item.id && failure.platform === name)
            ? 'needs-attention' : status];
        })),
      })),
    };
  }));
}

const workerClaim = checkedPost.extend({ claimId: z.string().uuid() });
const youtubeLink = z.string().url().max(200).refine(value => {
  const url = new URL(value);
  return url.origin === 'https://www.youtube.com' && !url.username && !url.password &&
    /^\/post\/[a-zA-Z0-9_-]+$/.test(url.pathname) && !url.search && !url.hash;
});

const workerActions = {
  'GET youtube-queue': async ({ db }) => {
    ensure(livePublishing(), 403, 'Live publishing is disabled.');
    const queued = await db.collection('studioPosts').where('publications.youtube-community.state', '==', 'browser-queued').limit(25).get();
    return json({ items: queued.docs.map(doc => ({ id: doc.id, version: doc.get('version') })) });
  },
  'POST youtube-claim': async ({ db, request }) => {
    ensure(livePublishing(), 403, 'Live publishing is disabled.');
    const input = await body(request, workerClaim);
    const ref = db.collection('studioPosts').doc(input.id);
    const job = await db.runTransaction(async tx => {
      const post = data(await tx.get(ref));
      currentApproval(post, input.version);
      const delivery = post.publications[youtube];
      ensure(delivery?.state === 'browser-queued' || (delivery?.state === 'browser-claimed' && delivery.claimId === input.claimId),
        409, 'This YouTube job is already claimed or finished.');
      if (delivery.state === 'browser-queued') {
        tx.update(ref, new FieldPath('publications', youtube), { ...delivery, state: 'browser-claimed', claimId: input.claimId });
      }
      return { id: input.id, version: input.version, channel: delivery.channel, caption: post.caption, hashtags: post.hashtags, imageCount: slidesFor(post).length };
    });
    return json(job);
  },
  'GET youtube-image': async ({ db, bucket, params }) => {
    ensure(livePublishing(), 403, 'Live publishing is disabled.');
    const input = workerClaim.parse({ id: params.get('id'), version: Number(params.get('version')), claimId: params.get('claimId') });
    const post = data(await db.collection('studioPosts').doc(input.id).get());
    currentApproval(post, input.version);
    const delivery = post.publications[youtube];
    ensure(delivery?.state === 'browser-claimed' && delivery.claimId === input.claimId, 409, 'No matching YouTube job.');
    const index = z.coerce.number().int().nonnegative().parse(params.get('slide') ?? 0);
    const image = slidesFor(post)[index];
    ensure(image, 404, 'Slide not found.');
    return readImage(bucket, image);
  },
  'POST youtube-complete': async ({ db, request }) => {
    const input = await body(request, workerClaim.extend({ url: youtubeLink }));
    const ref = db.collection('studioPosts').doc(input.id);
    await db.runTransaction(async tx => {
      const post = data(await tx.get(ref));
      currentApproval(post, input.version);
      const delivery = post.publications[youtube];
      ensure(delivery?.claimId === input.claimId, 409, 'No matching YouTube job.');
      if (delivery.state === 'published' && delivery.url === input.url) return;
      ensure(delivery.state === 'browser-claimed', 409, 'This YouTube job is already finished.');
      tx.update(ref, new FieldPath('publications', youtube), { ...delivery, state: 'published', url: input.url, publishedAt: Date.now() });
      if (!post.firstPublishedDay) tx.update(ref, { firstPublishedDay: firstPublication(post) });
      audit(db, tx, ref.id, 'youtube-worker', 'youtube-published', { version: post.version, url: input.url });
    });
    return json({ ok: true });
  },
};

const folderRoot = '1fS6zLupii_dsNux3JLZAiov6OuWUYxCc';
const folderIndex = z.number().int().min(1).max(999999);
const isDispatched = post => Object.values(post.publications ?? {}).some(item => item.state !== 'manual-ready');
const studioDay = () => activityDay.format(new Date());

async function folderCatalog(drive) {
  const entries = (await drive.children(folderRoot))
    .filter(file => file.mimeType === 'application/vnd.google-apps.folder' && folderNumber(file.name))
    .map(file => ({ ...file, number: folderNumber(file.name) }))
    .sort((a, b) => a.number - b.number);
  return entries;
}

async function findDriveFolder(drive, number) {
  const folders = (await folderCatalog(drive)).filter(folder => folder.number === number);
  ensure(folders.length === 1, 409, folders.length ? 'More than one Drive folder uses that number.' : 'That numbered folder is missing.');
  const [folder] = folders;
  return folder;
}

async function readFolderPhotos(number) {
  const drive = await driveClient();
  const folder = await findDriveFolder(drive, number);
  const files = (await drive.children(folder.id)).filter(file => /^image\//.test(file.mimeType) && !file.appProperties?.studioEdit)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
  ensure(files.length && files.length <= 35, 400, 'Choose a folder with 1–35 supported images.');
  return { drive, folder, files };
}

async function importFolder(db, bucket, request, uid) {
  const { number } = await body(request, z.object({ number: folderIndex }));
  const posts = db.collection('studioPosts');
  const ref = posts.doc(hash('drive-folder', number));
  const existing = await ref.get();
  if (existing.exists) return json({ id: ref.id, used: existing.get('state') === 'skipped' || isDispatched(existing.data()) });
  const { drive, folder, files } = await readFolderPhotos(number);
  const legacyRefs = files.map(file => posts.doc(hash('dot', 'drive-' + file.id)));
  const legacy = await db.getAll(...legacyRefs);
  if (legacy.some(doc => doc.exists && (doc.get('state') === 'skipped' || isDispatched(doc.data())))) {
    return json({ used: true });
  }
  const images = await Promise.all(files.map(file => drive.photo(file)));
  const prior = legacy.filter(doc => doc.exists).map(doc => doc.data());
  const suggestion = await captionModel({
    folder: folder.name, existingCaptions: prior.map(post => post.caption),
    feedback: 'Write one draft about the shared topic of these photos. Identify the headline slide.',
  }, images.slice(0, 10));
  const allSlides = await Promise.all(images.map(image => storeImage(bucket, image)));
  const { slideOrder, slides } = orderSlides(allSlides, suggestion.cover);
  const flags = { factual: [...new Set([...prior.flatMap(post => post.warnings.factual), 'Verify factual claims in the draft and on every slide.'])].slice(-20),
    attribution: [...new Set([...prior.flatMap(post => post.warnings.attribution), 'Confirm reuse rights and credit for every slide.'])].slice(-20) };
  const preferences = await db.collection('studioPreferences').doc(uid).get();
  return db.runTransaction(async tx => {
    const [current, ...old] = await tx.getAll(ref, ...legacyRefs);
    if (current.exists) return json({ id: ref.id, used: current.get('state') === 'skipped' || isDispatched(current.data()) });
    if (old.some(doc => doc.exists && (doc.get('state') === 'skipped' || isDispatched(doc.data())))) return json({ used: true });
    tx.create(ref, { ...copy.parse(suggestion), folderNumber: number, folderName: folder.name, batchId: 'drive-folders',
      order: number - 1, allSlides, slideOrder, slides, image: slides[0], warnings: flags,
      platforms: preferences.get('platforms') ?? [youtube], state: 'review', version: 1, approval: null,
      pending: null, publications: {}, createdAt: Date.now() });
    for (const doc of old) if (doc.exists) tx.update(doc.ref, { supersededBy: ref.id });
    for (const file of files) tx.set(db.collection('studioDriveFiles').doc(hash('drive-' + file.id)), { postId: ref.id });
    return json({ id: ref.id, used: false }, 201);
  });
}

function checkPhotoRefresh(post, expectedVersion) {
  editable(post, expectedVersion);
  ensure(post.folderNumber && !post.dispatchDay && ['review', 'approved'].includes(post.state), 409,
    'Only unsent Drive folder drafts can refresh photos.');
  ensure(!post.pending, 409, 'Resolve the open revision request before refreshing photos.');
}

async function refreshFolderPhotos(db, bucket, request, uid) {
  const input = await body(request, checkedPost);
  const posts = db.collection('studioPosts');
  const ref = posts.doc(input.id);
  const post = data(await ref.get());
  checkPhotoRefresh(post, input.version);
  const { drive, files } = await readFolderPhotos(post.folderNumber);
  const images = await Promise.all(files.map(async file => storeImage(bucket, await drive.photo(file))));
  const fields = refreshSlides(post, images);
  const mappings = files.map(file => db.collection('studioDriveFiles').doc(hash('drive-' + file.id)));
  const legacyRefs = files.map(file => posts.doc(hash('dot', 'drive-' + file.id)));
  return db.runTransaction(async tx => {
    checkPhotoRefresh(data(await tx.get(ref)), input.version);
    const [owners, legacy] = await Promise.all([tx.getAll(...mappings), tx.getAll(...legacyRefs)]);
    ensure(owners.every(doc => !doc.exists || doc.get('postId') === ref.id) &&
      legacy.every(doc => !doc.exists || (!isDispatched(doc.data()) && doc.get('state') !== 'skipped' &&
        !doc.get('pending') && (!doc.get('supersededBy') || doc.get('supersededBy') === ref.id))),
    409, 'A Drive photo belongs to another active or previously used post.');
    for (const owner of owners) if (!owner.exists) tx.create(owner.ref, { postId: ref.id });
    for (const old of legacy) if (old.exists && !old.get('supersededBy')) tx.update(old.ref, { supersededBy: ref.id });
    if (!fields) return json({ changed: false });
    tx.update(ref, changed(post, { ...fields, photosRefreshVersion: post.version + 1, cropOriginal: null }));
    audit(db, tx, ref.id, uid, 'refresh-photos', { version: post.version + 1, count: images.length });
    return json({ changed: true });
  });
}

function readPost(doc) {
  const post = doc.data();
  return {
    id: doc.id, order: post.order, folderNumber: post.folderNumber, folderName: post.folderName, dispatchDay: post.dispatchDay,
    caption: post.caption, hashtags: post.hashtags, hasCrop: Boolean(post.cropOriginal), photosRefreshVersion: post.photosRefreshVersion,
    editedSlides: (post.slideOriginals ?? []).flatMap((image, index) => image ? [index] : []),
    slideCount: (post.allSlides ?? slidesFor(post)).length, slideOrder: post.slideOrder ?? [0],
    xOrder: post.xOrder?.map(index => post.slideOrder[index]) ?? (post.slideOrder ?? [0]).slice(0, 4),
    warnings: post.warnings, platforms: post.platforms, livePublishing: livePublishing(), youtubeBrowser: youtubeReady(),
    state: post.state, version: post.version, pending: post.pending, lastImageEdit: post.lastImageEdit ?? null,
    publications: Object.fromEntries(Object.entries(post.publications).map(([key, value]) =>
      [key, { state: value.state, remoteId: value.remoteId, url: value.url }])),
  };
}

let connectionCache;
async function connectedPlatforms() {
  if (connectionCache && Date.now() < connectionCache.expires) return connectionCache.promise;
  const accounts = JSON.parse(process.env.STUDIO_POSTONCE_ACCOUNTS || '{}');
  const lookup = process.env.STUDIO_POSTONCE_API_KEY ? listAccounts().catch(() => []) : Promise.resolve([]);
  const promise = lookup.then(active => destination.options.filter(name => name === youtube ? youtubeReady() :
    active.some(account => account.id === accounts[name] && account.status === 'active' &&
      account.capabilities?.destination !== false && account.capabilities?.images !== false)));
  connectionCache = { expires: Date.now() + 30_000, promise };
  return promise;
}

async function dailyStudio(db, params, preview) {
  const start = folderIndex.parse(Number(params.get('start') ?? 1178));
  const day = studioDay();
  const cutoff = Date.now() - 26 * 3600000;
  const [folders, history, recent, completed] = await Promise.all([
    db.collection('studioPosts').where('folderNumber', '>', 0).get(),
    db.collection('studioPosts').where('firstPublishedDay', '==', day).count().get(),
    db.collection('studioPosts').where(new FieldPath('publications', youtube, 'at'), '>=', cutoff).get(),
    db.collection('studioPosts').where(new FieldPath('publications', youtube, 'publishedAt'), '>=', cutoff).get(),
  ]);
  const counts = { published: history.data().count, youtubePublished: 0, queued: 0, claimed: 0 };
  const jobs = new Map([...recent.docs, ...completed.docs].map(doc => [doc.id, doc]));
  for (const doc of jobs.values()) {
    const delivery = doc.get(new FieldPath('publications', youtube));
    if (delivery.state === 'published' && activityDay.format(new Date(delivery.publishedAt ?? delivery.at)) === day) counts.youtubePublished++;
    if (activityDay.format(new Date(delivery.at)) !== day) continue;
    if (delivery.state === 'browser-queued') counts.queued++;
    if (delivery.state === 'browser-claimed') counts.claimed++;
  }
  const configured = await connectedPlatforms();
  const posts = folders.docs.map(readPost);
  return json({ ...folderQueue(posts, day, start), day,
    drafts: posts.filter(post => post.state !== 'skipped' && (!post.dispatchDay || post.dispatchDay === day)),
    numbers: posts.map(post => post.folderNumber), counts,
    configured, preview, youtubeCarousels: youtubeCarousels(), limits: mediaLimits, live: !preview && livePublishing() });
}

async function publishDay(db, bucket, request, uid) {
  ensure(livePublishing(), 403, 'Live publishing is disabled.');
  const { posts } = await body(request, z.object({ posts: z.array(checkedPost).min(1).max(3) }));
  ensure(new Set(posts.map(post => post.id)).size === posts.length, 400, 'Duplicate posts in the publishing request.');
  const accounts = JSON.parse(process.env.STUDIO_POSTONCE_ACCOUNTS || '{}');
  const day = studioDay();
  const connected = await connectedPlatforms();
  const plans = await db.runTransaction(async tx => {
    const refs = posts.map(post => db.collection('studioPosts').doc(post.id));
    const docs = await tx.getAll(...refs);
    const prepared = docs.map((doc, index) => {
      const post = data(doc);
      currentApproval(post, posts[index].version);
      ensure(post.folderNumber && !post.dispatchDay, 409, 'A selected folder was already sent or is no longer eligible.');
      ensure(post.platforms.every(name => connected.includes(name)), 409, 'A selected destination is disconnected.');
      return { post, plan: publishingPlan(post, accounts, true) };
    });
    prepared.forEach(({ post, plan }, index) => {
      reserveDelivery(db, tx, refs[index], post, plan, accounts, uid);
      tx.update(refs[index], { dispatchDay: day });
    });
    return prepared.map(({ plan }) => plan);
  });
  const failed = await Promise.all(plans.map((plan, index) => sendReserved(db, bucket, posts[index], plan)));
  return json({ failed: failed.flat() });
}

function historyDelivery(name, delivery) {
  const url = publicationUrl(delivery.url);
  const refreshable = name !== youtube && Boolean(delivery.remoteId) &&
    (!terminal.has(delivery.state) || (delivery.state === 'published' && !url));
  const state = name !== youtube && delivery.state === 'sending' && !delivery.remoteId
    ? 'needs-attention' : delivery.state;
  const resumable = state === 'needs-attention' && supportedDestination(name) && livePublishing();
  return { state, url, refreshable, resumable, captionEditable: resumable && !delivery.mediaUrls && !delivery.mediaUrl,
    resumeCaption: delivery.resumeCaption ?? null, diagnostic: delivery.diagnostic ?? null };
}

async function postingHistory(db, params) {
  const before = params.get('before') ?? studioDay();
  const last = new Date(`${before}T00:00:00Z`);
  ensure(Number.isFinite(last.getTime()) && last.toISOString().slice(0, 10) === before, 400, 'Choose a valid date.');
  const first = new Date(last.getTime() - 29 * 86400000).toISOString().slice(0, 10);
  const snapshots = await Promise.all(['dispatchDay', 'firstPublishedDay'].map(field =>
    db.collection('studioPosts').where(field, '>=', first).where(field, '<=', before).get()));
  const docs = new Map(snapshots.flatMap(snapshot => snapshot.docs.map(doc => [doc.id, doc])));
  const items = [...docs.values()].flatMap(doc => {
    const post = doc.data();
    const day = post.dispatchDay ?? post.firstPublishedDay;
    if (day < first || day > before) return [];
    return [{ id: doc.id, version: post.version, day, number: post.folderNumber ?? null, order: post.order, caption: post.caption,
      platforms: post.platforms,
      statuses: Object.fromEntries(Object.entries(post.publications ?? {}).map(([name, delivery]) =>
        [name, historyDelivery(name, delivery)])) }];
  }).sort((a, b) => b.day.localeCompare(a.day) || (a.number ?? a.order) - (b.number ?? b.order));
  return json({ items, before: new Date(last.getTime() - 30 * 86400000).toISOString().slice(0, 10) });
}

const adminActions = {
  'GET posting-history': ({ db, params }) => postingHistory(db, params),
  'GET daily': ({ db, params, preview }) => dailyStudio(db, params, preview),
  'GET drive-folders': async () => {
    const folders = await folderCatalog(await driveClient());
    ensure(folders.length, 502, 'Drive returned no numbered folders. Verify Studio’s Drive account can see Downloaded Photos in the shared drive.');
    return json(folders.map(({ number, name }) => ({ number, name })));
  },
  'POST import-folder': ({ db, bucket, request, uid }) => importFolder(db, bucket, request, uid),
  'POST refresh-folder-photos': ({ db, bucket, request, uid }) => refreshFolderPhotos(db, bucket, request, uid),
  'POST publish-day': ({ db, bucket, request, uid }) => publishDay(db, bucket, request, uid),
  'GET batches': async ({ db, params }) => {
    let query = db.collection('studioBatches').orderBy(FieldPath.documentId()).limit(51);
    if (params.has('after')) query = query.startAfter(id.parse(params.get('after')));
    const page = (await query.get()).docs;
    return json({ items: page.slice(0, 50).map(doc => ({ id: doc.id, ...doc.data() })), next: page.length > 50 ? page[49].id : null });
  },
  'GET posts': async ({ db, params }) => {
    const batchId = id.parse(params.get('batchId'));
    const snapshot = await db.collection('studioPosts').where('batchId', '==', batchId).get();
    return json(snapshot.docs.filter(doc => !doc.get('supersededBy')).map(doc => {
      const post = doc.data();
      return {
        id: doc.id, order: post.order, caption: post.caption, hashtags: post.hashtags, hasCrop: Boolean(post.cropOriginal),
        warnings: post.warnings, platforms: post.platforms, livePublishing: livePublishing(), youtubeBrowser: youtubeReady(), state: post.state, version: post.version, pending: post.pending,
        lastImageEdit: post.lastImageEdit ?? null,
        publications: Object.fromEntries(Object.entries(post.publications).map(([key, value]) => [key, { state: value.state, remoteId: value.remoteId, url: value.url }])),
      };
    }).sort((a, b) => a.order - b.order));
  },
  'GET next-posts': async ({ db, params }) => {
    const batchId = id.parse(params.get('batchId'));
    const posts = await db.collection('studioPosts').where('batchId', '==', batchId).get();
    return json(runSelection(posts).map(runItem));
  },
  'GET youtube-status': async ({ db }) => {
    const now = Date.now();
    const day = activityDay.format(new Date(now));
    const path = new FieldPath('publications', youtube);
    const recent = await db.collection('studioPosts')
      .where(new FieldPath('publications', youtube, 'at'), '>=', now - 26 * 60 * 60 * 1000)
      .select(path).get();
    const counts = { queued: 0, claimed: 0, published: 0, attention: 0 };
    for (const doc of recent.docs) {
      const delivery = doc.get(path);
      if (activityDay.format(new Date(delivery.at)) !== day) continue;
      switch (delivery.state) {
        case 'browser-queued': counts.queued++; break;
        case 'browser-claimed': counts.claimed++; break;
        case 'published': counts.published++; break;
        default: counts.attention++; break;
      }
    }
    return json({ ...counts, configured: youtubeReady(), enabled: livePublishing() });
  },
  'GET publishing-runs': ({ db, params }) => listRuns(db, params),
  'GET weekly-activity': async ({ db, params }) => {
    const start = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(params.get('start'));
    const date = new Date(`${start}T00:00:00Z`);
    ensure(!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === start && date.getUTCDay() === 1,
      400, 'Choose a valid Monday.');
    const days = Array.from({ length: 7 }, (_, index) =>
      new Date(date.getTime() + index * 86_400_000).toISOString().slice(0, 10));
    const counts = new Map(days.map(day => [day, 0]));
    const snapshot = await db.collection('studioPosts').where('firstPublishedDay', '>=', days[0])
      .where('firstPublishedDay', '<=', days[6]).select('firstPublishedDay').get();
    for (const doc of snapshot.docs) {
      const day = doc.get('firstPublishedDay');
      counts.set(day, counts.get(day) + 1);
    }
    return json(days.map(date => ({ date, count: counts.get(date) })));
  },
  'GET image': async ({ db, bucket, params }) => {
    const post = data(await db.collection('studioPosts').doc(id.parse(params.get('id'))).get());
    ensure(String(post.version) === params.get('version'), 409, 'Refresh to view the current image.');
    if (params.has('slide')) {
      const image = (post.allSlides ?? slidesFor(post))[z.coerce.number().int().nonnegative().parse(params.get('slide'))];
      ensure(image, 404, 'Slide not found.');
      return readImage(bucket, image);
    }
    return readImage(bucket, params.get('original') === 'true' ? post.cropOriginal ?? post.image : post.image);
  },
  'POST rewrite-caption': ({ db, bucket, request }) => rewriteCaption(db, bucket, request),
  'POST mutate': ({ db, bucket, request, uid, preview }) => mutatePost(db, bucket, request, uid, preview),
  'POST approve-batch': ({ db, request, uid }) => approveBatch(db, request, uid),
  'POST publish': ({ db, bucket, request }) => publish(db, bucket, request),
  'POST publish-next': ({ db, bucket, request, uid }) => publishNext(db, bucket, request, uid),
  'POST publish-now': ({ db, bucket, request, uid }) => publishNow(db, bucket, request, uid),
};

const dotActions = {
  'POST dot-submit': ({ db, bucket, request }) => submit(db, bucket, request),
  'POST dot-resolve': ({ db, bucket, request }) => resolveRevision(db, bucket, request),
  'GET dot-revisions': async ({ db, params }) => {
    let query = db.collection('studioRevisions').where('state', '==', 'pending').orderBy(FieldPath.documentId()).limit(51);
    if (params.has('after')) query = query.startAfter(id.parse(params.get('after')));
    const page = (await query.get()).docs;
    return json({
      items: page.slice(0, 50).map(doc => {
        const { image, requestedBy, ...revision } = doc.data();
        return { id: doc.id, ...revision, imageUrl: `/api/studio/dot/image?id=${doc.id}` };
      }),
      next: page.length > 50 ? page[49].id : null,
    });
  },
  'GET dot-image': async ({ db, bucket, params }) => {
    const revision = data(await db.collection('studioRevisions').doc(id.parse(params.get('id'))).get());
    ensure(revision.state === 'pending', 404, 'Pending revision not found.');
    return readImage(bucket, revision.image);
  },
};

export default async function handler(request) {
  try {
    const url = new URL(request.url);
    const params = url.searchParams;
    const dotRoute = /^\/api\/studio\/dot\/([a-z]+)$/.exec(url.pathname)?.[1];
    const action = dotRoute && Object.hasOwn(dotRoutes, dotRoute) ? dotRoutes[dotRoute] : params.get('action');
    const key = `${request.method} ${action}`;
    const preview = process.env.CONTEXT === 'deploy-preview' || /^deploy-preview-\d+--.+\.netlify\.app$/.test(url.hostname);
    const dot = Object.hasOwn(dotActions, key);
    const worker = Object.hasOwn(workerActions, key);
    ensure(dot || worker || Object.hasOwn(adminActions, key), 404, 'Studio endpoint not found.');
    if (dot) authorizeService(request, process.env.STUDIO_DOT_TOKEN, 'Dot');
    if (worker) {
      ensure(youtubeReady(), 503, 'YouTube browser publishing is not configured.');
      authorizeService(request, process.env.STUDIO_YOUTUBE_WORKER_TOKEN, 'YouTube worker');
    }
    const app = initialize();
    const uid = dot ? 'dot' : worker ? 'youtube-worker' : await authorizeAdmin(request, app);
    if (preview && request.method === 'POST') {
      ensure(!['publish-day', 'publish-now', 'publish-next', 'youtube-claim', 'youtube-complete'].includes(action),
        403, 'Live publishing is disabled on Deploy Previews.');
      if (action === 'publish') {
        const input = await request.clone().json().catch(() => null);
        ensure(input?.refresh === true, 403, 'Live publishing is disabled on Deploy Previews.');
      }
    }
    const run = dot ? dotActions[key] : worker ? workerActions[key] : adminActions[key];
    return await run({ request, params, uid, preview, db: getFirestore(app), bucket: getStorage(app).bucket() });
  } catch (error) {
    if (error instanceof StudioError) return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError) return json({ error: `Invalid request field: ${error.issues[0]?.path.join('.') || 'body'}.` }, 400);
    console.error('Studio request failed', { name: error?.name, code: error?.code });
    return json({ error: 'Studio could not complete the request. Try again or contact the site administrator.' }, 500);
  }
}
