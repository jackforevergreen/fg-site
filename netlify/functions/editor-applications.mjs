import { randomBytes } from 'node:crypto';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { z } from 'zod';

const link = z.string().trim().max(2048).url().regex(/^https?:\/\//i)
  .transform(value => new URL(value).href);
const application = z.object({
  videos: z.array(link).length(3).refine(values => new Set(values).size === 3),
  name: z.string().trim().min(1).max(120),

  note: z.string().trim().min(1).max(1000),
}).and(z.union([
  z.object({ source: z.literal('upwork') }),
  z.object({ source: z.literal('direct').optional(), email: z.string().trim().max(254).email() }),
]));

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

export async function results(request, authenticate = verify, read = list) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const token = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  const user = token && await authenticate(token).catch(() => null);
  if (!user) return new Response(null, { status: 401, headers });
  if (user.studioAdmin !== true) return new Response(null, { status: 403, headers });
  return Response.json(await read(), { headers });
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

export default request => request.method === 'GET' ? results(request) : handle(request, save);
export const config = {
  path: '/api/editor-applications',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip'] },
};
