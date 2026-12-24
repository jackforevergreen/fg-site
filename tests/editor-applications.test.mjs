import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, results } from '../netlify/functions/editor-applications.mjs';

const videos = [1, 2, 3].map(i => 'https://example.com/' + i);
const request = body => new Request('https://example.org/api/editor-applications', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hourlyRate: 25.50, ...body }),
});

test('only confirms after writing the matching code and the application details', async () => {
  let row;
  const response = await handle(request({ videos, note: ' Climate stories ' }), values => { row = values; });
  assert.equal(response.status, 201);
  assert.equal(row.code, (await response.json()).code);
  assert.deepEqual(row.videos, videos);
  assert.deepEqual(Object.keys(row).sort(), ['code', 'hourlyRate', 'note', 'submitted', 'videos']);
  assert.equal(row.note, "Climate stories");
  assert.equal(row.hourlyRate, 25.5);
});

test('rejects invalid submissions before writing', async () => {
  for (const body of [
    { videos, note: 'Email alex@example.org' },
    { videos, hourlyRate: undefined, note: 'Hi' },
    { videos, hourlyRate: 0, note: 'Hi' },
    { videos, note: 'Call (212) 555-0101' },
    { videos, note: ' ' },
    { videos: videos.slice(1), note: 'Hi' },
    ...[videos[1], 'javascript:alert(1)', 'https://'].map(value => ({ videos: [value, ...videos.slice(1)], note: 'Hi' })),
  ]) assert.equal((await handle(request(body), assert.fail)).status, 400);
});

test('reports storage failure', async () => {
  assert.equal((await handle(request({ videos, note: 'Hi' }), () => Promise.reject(new Error()))).status, 503);
});

const reviewer = {
  email: 'reviewer@example.org',
  email_verified: true,
  firebase: { sign_in_provider: 'google.com' },
};
const fingerprint = email => createHash('sha256').update(email).digest('hex');
const emptyTeam = { emails: async () => [] };
const reviewers = new Set([reviewer.email, 'other@example.org'].map(fingerprint));
const reviewUrl = 'https://example.org/api/editor-applications';

test('only allowlisted Google accounts can read applications', async () => {
  const url = 'https://example.org/api/editor-applications';
  const req = new Request(url, { headers: { Authorization: 'Bearer token' } });
  assert.equal((await results(new Request(url), assert.fail, assert.fail)).status, 401);
  assert.equal((await results(req, async () => { throw new Error(); }, assert.fail)).status, 401);
  assert.equal((await results(req, async () => ({}), assert.fail)).status, 403);
  assert.equal((await results(req, async () => ({ ...reviewer, email_verified: false }), assert.fail, assert.fail, reviewers, emptyTeam)).status, 403);
  assert.equal((await results(req, async () => ({ ...reviewer, email: 'stranger@example.org' }), assert.fail, assert.fail, reviewers, emptyTeam)).status, 403);
  const response = await results(req, async () => reviewer, async () => [
    { videos, name: 'Alex', email: 'alex@example.org', scores: { [fingerprint(reviewer.email)]: 8, [fingerprint('other@example.org')]: 9 } },
    { videos },
  ], assert.fail, reviewers, emptyTeam);
  assert.deepEqual(await response.json(), [
    { videos, myScore: 8, reviewCount: 2 },
    { videos, myScore: null, reviewCount: 0 },
  ]);
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('discard contact fields from older forms on both routes', async () => {
  for (const source of ['direct', 'upwork']) {
    let saved;
    const body = { videos, note: 'Nature', source, name: 'Alex', email: 'alex@example.org', phone: '5551234' };
    assert.equal((await handle(request(body), row => { saved = row; })).status, 201);
    assert.deepEqual(Object.keys(saved).sort(), ['code', 'hourlyRate', 'note', 'submitted', 'videos']);
  }
});

test('only saves a valid score to the signed-in reviewer', async () => {
  const code = '0123456789AB';
  const patch = score => new Request(reviewUrl, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, score, reviewer: 'other@example.org' }),
  });
  for (const score of [0, 11, 4.5, '7']) {
    assert.equal((await results(patch(score), async () => reviewer, assert.fail, assert.fail, reviewers, emptyTeam)).status, 400);
  }
  const response = await results(patch(7), async () => reviewer, assert.fail, async (value, email) => {
    assert.deepEqual(value, { code, score: 7 });
    assert.equal(email, fingerprint(reviewer.email));
    return true;
  }, reviewers, emptyTeam);
  assert.equal(response.status, 204);
});

test('content manager can grant and revoke access without delegating management', async () => {
  const team = new Set();
  let saved;
  const store = {
    emails: async () => [...team],
    change: async (email, grant) => grant ? team.add(email) : team.delete(email),
    save: async entry => { saved = entry; },
  };
  const manager = 'content@forevergreen.earth';
  const guest = 'guest@example.org';
  const call = (email, body, path = '') => results(new Request(reviewUrl + path, {
    method: body ? 'PATCH' : 'GET', headers: { Authorization: 'Bearer test' },
    body: JSON.stringify(body),
  }), async () => ({ ...reviewer, email }), async () => [], async () => true, undefined, store);
  assert.equal((await call('content@forvergreen.earth')).status, 403);
  assert.equal((await call(manager)).headers.get('X-Manage-Reviewers'), 'true');
  assert.equal((await call(manager, { action: 'grant', email: guest.toUpperCase() })).status, 204);
  assert.deepEqual(await (await call(manager, undefined, '?team')).json(), [guest]);
  assert.equal((await call(guest)).headers.get('X-Manage-Reviewers'), 'false');
  assert.equal((await call(guest, undefined, '?team')).status, 403);
  assert.equal((await call(guest, { action: 'grant', email: 'other@example.org' })).status, 403);
  assert.equal((await call(guest, { action: 'add', videos: [] })).status, 400);
  assert.equal((await call(guest, { action: 'add', videos: videos.slice(0, 1), email: guest })).status, 201);
  assert.equal(saved.email, undefined);
  assert.equal((await call(guest, { code: saved.code, score: 7 })).status, 204);
  assert.equal((await call(manager, { action: 'revoke', email: manager })).status, 409);
  assert.equal((await call(manager, { action: 'revoke', email: guest })).status, 204);
  assert.equal((await call(guest)).status, 403);
  assert.equal((await call(guest, { code: saved.code, score: 6 })).status, 403);
});
