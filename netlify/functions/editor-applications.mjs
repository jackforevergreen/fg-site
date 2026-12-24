import { createHash, randomBytes } from 'node:crypto';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { z } from 'zod';

const link = z.string().trim().max(2048).url().regex(/^https?:\/\//i)
  .transform(value => new URL(value))
  .refine(url => !url.username && !url.password)
  .transform(url => url.href);
const application = z.object({
  videos: z.array(link).length(3).refine(values => new Set(values).size === 3),
  note: z.string().trim().min(1).max(1000)
    .refine(note => !/[^\s@]+@[^\s@]+\.[^\s@]+|(?:\d[ ().+-]*){7,}/.test(note)),
  hourlyRate: z.number().finite().positive(),
});

function app() {
  return getApps()[0] ?? initializeApp({
    credential: cert(JSON.parse(process.env.STUDIO_FIREBASE_SERVICE_ACCOUNT)),
  });
}

function collection() {
  return getFirestore(app()).collection('editorApplications');
}

async function save(entry) {
  await collection().doc(entry.code).create(entry);
}

async function verify(token) {
  return getAuth(app()).verifyIdToken(token, true);
}

async function list() {
  const snapshot = await collection().orderBy('submitted', 'desc').get();
  return snapshot.docs.map(doc => doc.data());
}

// SHA-256 fingerprints of the four Google accounts that manage reviewer access.
const managers = new Set([
  "891c3d32ed6cf1518172364ef9221447d192a25de7f959c323f1a073f3854afd",
  "c99935c4da17ef5680a9a8d27ee03ab7737a9393f4bd528ffe69e9834cea6184",
  "4a439ff7b3e271a32d82acc64a393fff7b4a83d0d6c484371332d504c5f12ad1",
  "a076dd1354fe841c25b4cce1df681dd948a4cbcceb73a6b7c8df6cecf86b5807"
]);

const fingerprint = email => createHash('sha256').update(email.toLowerCase()).digest('hex');
const directory = () => getFirestore(app()).collection('editorReviewers');
const access = {
  async emails() {
    return (await directory().get()).docs.map(doc => doc.get('email'));
  },
  async change(email, grant) {
    const ref = directory().doc(fingerprint(email));
    if (grant) await ref.set({ email });
    else await ref.delete();
  },
  save,
  async importRows(rows) {
    const ref = collection();
    const batch = ref.firestore.batch();
    for (const row of rows) batch.create(ref.doc(row.code), row);
    await batch.commit();
  },
};
const membership = z.object({
  action: z.enum(['grant', 'revoke']),
  email: z.string().trim().max(254).email().toLowerCase(),
});
const manual = application.extend({
  videos: z.array(link).min(1).max(5).refine(values => new Set(values).size === values.length),
  note: application.shape.note.optional().default('Added by a reviewer'),
  hourlyRate: application.shape.hourlyRate.optional(),
});

const imports = z.array(z.object({
  label: z.string().trim().min(1).max(120),
  videos: z.array(link.nullable()).min(1).max(5),
  hourlyRate: application.shape.hourlyRate.nullish(),
  note: z.string().trim().max(5000).refine(value =>
    !/[^\s@]+@[^\s@]+\.[^\s@]+|(?:\d[ ().+-]*){7,}/.test(value.replace(/https?:\/\/\S+/gi, '')),
    'Remove contact details').optional().default('Added by a reviewer'),
})).min(1).max(50);

function importErrors(rows, issues) {
  return issues.map(({ path, message }) => {
    const [i, field, index] = path;
    if (i === undefined) return 'Choose a JSON array of 1–50 editors.';
    const label = typeof rows[i]?.label === 'string' ? rows[i].label.slice(0, 120) : 'Unknown applicant';
    const where = index === undefined ? field || 'entry' : 'Video ' + (index + 1);
    const reason = index !== undefined ? 'Use an HTTP or HTTPS link without credentials, or null for a missing sample.' :
      field === 'hourlyRate' ? 'Use a positive number or null.' : message;
    return 'Row ' + (i + 1) + ' (' + label + ') · ' + where + ' — ' + reason;
  });
}
function sampleKey(value) {
  const url = new URL(value);
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'youtu.be') return 'yt:' + url.pathname.slice(1);
  if (host === 'youtube.com' && url.searchParams.has('v')) return 'yt:' + url.searchParams.get('v');
  if (host === 'drive.google.com') return host + url.pathname;
  return url.href;
}

const review = z.object({
  code: z.string().regex(/^[A-F0-9]{12}$/),
  score: z.number().int().min(1).max(10),
  comment: z.string().trim().max(2000).optional(),
});

const shortlist = review.pick({ code: true }).extend({
  action: z.literal('shortlist'),
  shortlisted: z.boolean(),
});

const noShot = review.pick({ code: true }).extend({ action: z.literal('noShot') });

export async function saveScore({ code, score, comment, shortlisted, action }, reviewer, name, ref = collection().doc(code)) {
  return ref.firestore.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return false;
    // Check inside the transaction so stale tabs cannot reopen an eliminated entry.
    if (snapshot.get('noShot')) return action === 'noShot' ? true : 'closed';
    if (action === 'noShot') {
      transaction.update(ref, { noShot: true, shortlisted: false, rejectedBy: reviewer });
    } else if (shortlisted !== undefined) {
      transaction.update(ref, { shortlisted });
    } else {
      transaction.set(ref, {
        scores: { [reviewer]: score },
        reviewerNames: { [reviewer]: name },
        ...(comment !== undefined && { comments: { [reviewer]: comment } }),
      }, { merge: true });
    }
    return true;
  });
}

export async function results(request, authenticate = verify, read = list, write = saveScore, allowed = managers, store = access) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const token = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  const user = token && await authenticate(token).catch(() => null);
  if (!user) return new Response(null, { status: 401, headers });
  const reviewer = user.email && fingerprint(user.email);
  const googleSignIn = user.firebase?.sign_in_provider === 'google.com' && user.email_verified === true;
  const deny = () => new Response(null, { status: 403, headers });
  if (!googleSignIn || !reviewer) return deny();
  const manager = allowed.has(reviewer);
  try {
    const emails = await store.emails();
    const reviewers = new Set([...allowed, ...emails.map(fingerprint)]);
    if (!reviewers.has(reviewer)) return deny();
    if (request.method === 'GET' && new URL(request.url).searchParams.has('team')) {
      return manager ? Response.json(emails.sort(), { headers }) : deny();
    }
    if (request.method === 'PATCH') {
      const body = await request.json().catch(() => null);
      if (body?.action === 'import') {
        if (!manager) return deny();
        const parsed = imports.safeParse(body.rows);
        if (!parsed.success) return Response.json({ errors: importErrors(body.rows, parsed.error.issues) }, { status: 400, headers });
        const existing = await read();
        const known = new Map();
        const identity = (label, keys) => JSON.stringify([label.trim().toLowerCase(), [...new Set(keys)].sort()]);
        const seen = new Set();
        const remember = (row, keys) => {
          seen.add(identity(row.label || '', keys));
          for (const key of keys) known.set(key, row.label || row.code);
        };
        for (const row of existing) remember(row, row.videos.filter(Boolean).map(sampleKey));
        const additions = [];
        const skipped = [];
        const warnings = [];
        for (const row of parsed.data) {
          const keys = row.videos.filter(Boolean).map(sampleKey);
          const id = identity(row.label, keys);
          if (seen.has(id) || (keys.length && seen.has(identity('', keys)))) {
            skipped.push(row.label);
            continue;
          }
          const overlaps = [...new Set(keys.filter(key => known.has(key)).map(key => known.get(key)))];
          if (overlaps.length) warnings.push(row.label + ' shares samples with ' + overlaps.join(', '));
          if (new Set(keys).size < keys.length) warnings.push(row.label + ' has repeated links.');
          if (keys.length < row.videos.length) warnings.push(row.label + ' has missing samples.');
          remember(row, keys);
          const code = createHash('sha256').update(id).digest('hex').slice(0, 12).toUpperCase();
          additions.push({ ...row, code, submitted: new Date().toISOString() });
        }
        if (additions.length) await store.importRows(additions);
        return Response.json({ added: additions.length, skipped, warnings }, { headers });
      }
      if (body?.action === 'add') {
        const parsed = manual.safeParse(body);
        if (!parsed.success) return new Response(null, { status: 400, headers });
        const code = randomBytes(6).toString('hex').toUpperCase();
        await store.save({ ...parsed.data, submitted: new Date().toISOString(), code });
        return Response.json({ code }, { status: 201, headers });
      }
      if (body?.action && !['shortlist', 'noShot'].includes(body.action)) {
        if (!manager) return deny();
        const parsed = membership.safeParse(body);
        if (!parsed.success) return new Response(null, { status: 400, headers });
        const { email, action } = parsed.data;
        if (allowed.has(fingerprint(email))) return new Response(null, { status: 409, headers });
        await store.change(email, action === 'grant');
        return new Response(null, { status: 204, headers });
      }
      const schema = body?.action === 'noShot' ? noShot : body?.action === 'shortlist' ? shortlist : review;
      const result = schema.safeParse(body);
      if (!result.success) return new Response(null, { status: 400, headers });
      const saved = await write(result.data, reviewer, user.name?.trim() || user.email.split('@')[0]);
      if (saved === 'closed') return new Response(null, { status: 409, headers });
      return new Response(null, { status: saved ? 204 : 404, headers });
    }
    const rows = await read();
    const names = new Map();
    for (const row of rows) {
      for (const [id, name] of Object.entries(row.reviewerNames ?? {})) names.set(id, name);
    }
    const ranked = rows.map(({ scores = {}, comments = {}, submitted, code, label, videos, note, hourlyRate, shortlisted = false, noShot = false }) => {
      const myScore = scores[reviewer] ?? null;
      const rated = [...reviewers].filter(id => typeof scores[id] === 'number');
      // Keep peer feedback off the wire until this reviewer has rated this editor.
      const peers = myScore === null ? [] : rated.filter(id => id !== reviewer).map(id => ({
        name: names.get(id) || 'Reviewer ' + ([...reviewers].indexOf(id) + 1),
        score: scores[id],
        comment: comments[id] ?? '',
      }));
      const average = rated.length ? rated.reduce((sum, id) => sum + scores[id], 0) / rated.length : -1;
      return { average, entry: {
        submitted, code, label, videos, note, hourlyRate, noShot, shortlisted: !noShot && shortlisted,
        myScore, myComment: comments[reviewer] ?? '', reviewCount: rated.length, peers,
      } };
    });
    ranked.sort((a, b) => Number(a.entry.noShot) - Number(b.entry.noShot)
      || b.average - a.average || b.entry.reviewCount - a.entry.reviewCount);
    const entries = ranked.map(({ entry }) => entry);
    headers['X-Manage-Reviewers'] = String(manager);
    return Response.json(entries, { headers });
  } catch (error) {
    console.error('Editor review request failed', error?.code ?? 'configuration or network');
    return new Response(null, { status: 503, headers });
  }
}

export async function handle(request, append) {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return new Response(null, { status: 415 });
  const result = application.safeParse(await request.json().catch(() => null));
  if (!result.success) return new Response(null, { status: 400 });
  const code = randomBytes(6).toString('hex').toUpperCase();
  try {
    await append({ submitted: new Date().toISOString(), code, ...result.data });
    return Response.json({ code }, { status: 201 });
  } catch (error) {
    console.error('Editor application write failed', error.response?.status ?? 'configuration or network');
    return new Response(null, { status: 503 });
  }
}

export default request => ['GET', 'PATCH'].includes(request.method) ? results(request) : handle(request, save);
export const config = {
  path: '/api/editor-applications',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip'] },
};
