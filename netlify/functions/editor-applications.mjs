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
};
const membership = z.object({
  action: z.enum(['grant', 'revoke']),
  email: z.string().trim().max(254).email().toLowerCase(),
});
const manual = application.extend({
  videos: z.array(link).min(1).max(3).refine(values => new Set(values).size === values.length),
  note: application.shape.note.optional().default('Added by a reviewer'),
  hourlyRate: application.shape.hourlyRate.optional(),
});

const review = z.object({
  code: z.string().regex(/^[A-F0-9]{12}$/),
  score: z.number().int().min(1).max(10),
});

async function saveScore({ code, score }, reviewer) {
  const ref = collection().doc(code);
  return ref.firestore.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return false;
    transaction.set(ref, { scores: { [reviewer]: score } }, { merge: true });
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
      if (body?.action === 'add') {
        const parsed = manual.safeParse(body);
        if (!parsed.success) return new Response(null, { status: 400, headers });
        const code = randomBytes(6).toString('hex').toUpperCase();
        await store.save({ ...parsed.data, submitted: new Date().toISOString(), code });
        return Response.json({ code }, { status: 201, headers });
      }
      if (body?.action) {
        if (!manager) return deny();
        const parsed = membership.safeParse(body);
        if (!parsed.success) return new Response(null, { status: 400, headers });
        const { email, action } = parsed.data;
        if (allowed.has(fingerprint(email))) return new Response(null, { status: 409, headers });
        await store.change(email, action === 'grant');
        return new Response(null, { status: 204, headers });
      }
      const result = review.safeParse(body);
      if (!result.success) return new Response(null, { status: 400, headers });
      const saved = await write(result.data, reviewer);
      return new Response(null, { status: saved ? 204 : 404, headers });
    }
    const entries = (await read()).map(({ scores = {}, submitted, code, videos, note, hourlyRate }) => ({
      submitted, code, videos, note, hourlyRate,
      myScore: scores[reviewer] ?? null,
      reviewCount: [...reviewers].filter(email => typeof scores[email] === 'number').length,
    }));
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
