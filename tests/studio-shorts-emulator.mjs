// Shorts job flow against disposable Firebase Auth and Firestore emulators, with a mocked Drive API.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import handler from '../netlify/functions/studio.mjs';

for (const key of ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST']) {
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
process.env.STUDIO_SHORTS_DRIVE_FOLDER = 'shortsRootFolder01';
const worker = process.env.STUDIO_SHORTS_WORKER_TOKEN = randomUUID() + randomUUID();

const runId = randomUUID().slice(0, 8);
const folderId = `canalStreet${runId}`;
const drive = {
  shortsRootFolder01: [{ id: folderId, name: '2026-12 Canal Street', mimeType: 'application/vnd.google-apps.folder' }],
  [folderId]: [
    { id: 'scriptDoc0001', name: 'Script', mimeType: 'application/vnd.google-apps.document' },
    { id: 'clipFolder001', name: 'clips', mimeType: 'application/vnd.google-apps.folder' },
  ],
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (resource, options) => {
  const url = new URL(resource instanceof Request ? resource.url : resource);
  if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'drive-token' });
  if (url.hostname !== 'www.googleapis.com') return realFetch(resource, options);
  if (url.pathname.endsWith('/export')) return new Response('﻿This is Canal Street. Louis Vuitton, Prada.');
  const parent = /^'([^']+)' in parents/.exec(url.searchParams.get('q') ?? '')?.[1];
  if (parent) return Response.json({ files: drive[parent] ?? [] });
  const fileId = decodeURIComponent(url.pathname.split('/').pop());
  return Response.json({ id: fileId, capabilities: { canListChildren: true } });
};

async function call(action, { token, payload, params } = {}, status = 200) {
  const query = new URLSearchParams({ action, ...params });
  const response = await handler(new Request(`https://studio.example/api/studio?${query}`, {
    method: payload ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(payload && { 'Content-Type': 'application/json' }) },
    body: payload && JSON.stringify(payload),
  }));
  const result = await response.json();
  assert.equal(response.status, status, `${action}: ${JSON.stringify(result)}`);
  return result;
}

const apiHost = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1`;
async function emulatorAuth(method, payload) {
  const response = await realFetch(`${apiHost}/accounts:${method}?key=test`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, returnSecureToken: true }),
  });
  return response.json();
}
const email = `shorts-${runId}@example.com`;
const password = randomUUID();
await call('shorts-folders', { token: 'not-a-token' }, 401); // also initializes the Firebase app
const account = await emulatorAuth('signUp', { email, password });
await getAuth().setCustomUserClaims(account.localId, { studioAdmin: true });
const admin = (await emulatorAuth('signInWithPassword', { email, password })).idToken;
const as = token => (action, options = {}, status) => call(action, { ...options, token }, status);
const studio = as(admin);
const mac = as(worker);

try {
  // Clear jobs left by earlier runs so this run's job is the one claimed.
  const db = getFirestore();
  for (const doc of (await db.collection('studioShortJobs').get()).docs) await doc.ref.delete();

  await mac('shorts-folders', {}, 401); // the worker token is not an admin sign-in
  await as(process.env.STUDIO_DOT_TOKEN)('shorts-claim', { payload: { claimId: randomUUID() } }, 401);
  let folders = await studio('shorts-folders');
  assert.deepEqual(folders.map(folder => [folder.name, folder.started]), [['2026-12 Canal Street', false]]);
  await studio('shorts-start', { payload: { folderId: 'notInRootFolder' } }, 404);
  const started = await studio('shorts-start', { payload: { folderId } });
  assert.equal(started.scriptFound, true);
  await studio('shorts-start', { payload: { folderId } }, 409);
  await studio('shorts-write', { payload: { projectId: folderId, count: 3, notes: '' } }, 409);

  const claimId = randomUUID();
  const { job } = await mac('shorts-claim', { payload: { claimId } });
  assert.equal(job.kind, 'catalog');
  assert.equal(job.project.script, 'This is Canal Street. Louis Vuitton, Prada.');
  assert.equal((await mac('shorts-claim', { payload: { claimId: randomUUID() } })).job, null);
  await mac('shorts-heartbeat', { payload: { jobId: job.id, claimId, progress: 'Transcribing 40%' } });
  assert.equal((await studio('shorts-project', { params: { id: folderId } })).job.progress, 'Transcribing 40%');
  await mac('shorts-complete', { payload: { jobId: job.id, claimId: randomUUID(), result: {} } }, 409);
  await mac('shorts-complete', { payload: { jobId: job.id, claimId, result: { summary: {} } } }, 400);
  await mac('shorts-complete', { payload: { jobId: job.id, claimId, result: {
    summary: { duration: 420.6, clipCount: 3, shotCount: 12, matchedShots: 11, wordCount: 30, transcriber: 'test' },
    segments: [{ t0: 0, t1: 1.5, text: 'This is Canal Street' }], warnings: ['1 shot had no matching clip.'],
  } } });
  let view = await studio('shorts-project', { params: { id: folderId } });
  assert.equal(view.cataloged, true);
  assert.equal(view.job.state, 'done');
  assert.equal(view.summary.matchedShots, 11);

  const draft = n => ({
    title: `Short ${n}`, hook: 'You can buy a fake Rolex for $100.', narration: 'You can buy a fake Rolex for one hundred dollars right here.',
    targetSeconds: 30, why: 'Concrete number up front.', beats: [{ text: 'Rolex table', sourceStart: 3.5, sourceEnd: 6 }],
  });
  const write = async count => {
    await studio('shorts-write', { payload: { projectId: folderId, count, notes: 'Lead with prices.' } });
    const id = randomUUID();
    const claimed = (await mac('shorts-claim', { payload: { claimId: id } })).job;
    assert.deepEqual([claimed.kind, claimed.input], ['write', { count, notes: 'Lead with prices.' }]);
    await mac('shorts-complete', { payload: { jobId: claimed.id, claimId: id, result: { scripts: Array.from({ length: count }, (_, n) => draft(n + 1)) } } });
  };
  await write(3);
  view = await studio('shorts-project', { params: { id: folderId } });
  assert.deepEqual(view.scripts.map(script => [script.title, script.state, script.estimatedSeconds]),
    [['Short 1', 'draft', 5], ['Short 2', 'draft', 5], ['Short 3', 'draft', 5]]);
  const [first] = view.scripts;
  await studio('shorts-script', { payload: { id: first.id, version: 1, operation: 'approve', narration: 'Edited narration line.' } });
  await studio('shorts-script', { payload: { id: first.id, version: 1, operation: 'save', title: 'Stale' } }, 409);

  // A rewrite replaces drafts but keeps approved scripts.
  await write(2);
  view = await studio('shorts-project', { params: { id: folderId } });
  assert.deepEqual(view.scripts.map(script => script.state).sort(), ['approved', 'draft', 'draft']);
  assert.equal(view.scripts.find(script => script.state === 'approved').narration, 'Edited narration line.');

  await studio('shorts-write', { payload: { projectId: folderId, count: 1, notes: '' } });
  const failing = randomUUID();
  const failJob = (await mac('shorts-claim', { payload: { claimId: failing } })).job;
  await mac('shorts-fail', { payload: { jobId: failJob.id, claimId: failing, error: 'No ANTHROPIC_API_KEY on the Mac mini.' } });
  view = await studio('shorts-project', { params: { id: folderId } });
  assert.deepEqual([view.job.state, view.job.error], ['failed', 'No ANTHROPIC_API_KEY on the Mac mini.']);
  folders = await studio('shorts-folders');
  assert.equal(folders[0].cataloged, true);
  console.log('Shorts emulator flow passed.');
} finally {
  globalThis.fetch = realFetch;
}
