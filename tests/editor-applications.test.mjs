import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, results, saveScore } from '../netlify/functions/editor-applications.mjs';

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
    { videos, myScore: 8, reviewCount: 2, shortlisted: false, noShot: false, myComment: '', peers: [{ name: 'Reviewer 2', score: 9, comment: '' }] },
    { videos, myScore: null, reviewCount: 0, shortlisted: false, noShot: false, myComment: '', peers: [] },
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

test('peer scores and comments stay private until the viewer rates the same editor', async () => {
  const peer = fingerprint('other@example.org');
  const mine = fingerprint(reviewer.email);
  const row = { scores: { [peer]: 9 }, comments: { [peer]: 'Great pacing' }, reviewerNames: { [peer]: 'Zack' } };
  const get = async () => (await results(new Request(reviewUrl, { headers: { Authorization: 'Bearer x' } }),
    async () => reviewer, async () => [row], assert.fail, reviewers, emptyTeam)).json();
  const [hidden] = await get();
  assert.deepEqual(hidden.peers, []);
  assert.equal(hidden.reviewCount, 1);
  assert.doesNotMatch(JSON.stringify(hidden), /Great pacing|Zack|9/);
  row.scores[mine] = 7;
  assert.deepEqual((await get())[0].peers, [{ name: 'Zack', score: 9, comment: 'Great pacing' }]);
});

test('shortlist changes are independent of review edits and comments are bounded', async () => {
  const code = '123456789ABC';
  let last;
  const patch = body => results(new Request(reviewUrl, { method: 'PATCH', headers: { Authorization: 'Bearer x' },
    body: JSON.stringify({ code, ...body }) }), async () => reviewer, assert.fail, async value => { last = value; return true; }, reviewers, emptyTeam);
  assert.equal((await patch({ score: 8, comment: ' Interesting ' })).status, 204);
  assert.deepEqual(last, { code, score: 8, comment: 'Interesting' });
  assert.equal((await patch({ score: 8, comment: 'a'.repeat(2001) })).status, 400);
  for (const shortlisted of [true, false]) {
    assert.equal((await patch({ action: 'shortlist', shortlisted, score: 2 })).status, 204);
    assert.deepEqual(last, { code, action: 'shortlist', shortlisted });
  }
});

test('manager import keeps five links and skips existing samples', async () => {
  const rows = [{ label: 'A', videos: [...videos, 'https://example.com/4', 'https://example.com/5'] }];
  const saved = [];
  const run = async () => (await results(new Request(reviewUrl, { method: 'PATCH', headers: { Authorization: 'Bearer x' },
    body: JSON.stringify({ action: 'import', rows }) }), async () => reviewer, async () => saved, assert.fail, reviewers,
    { ...emptyTeam, importRows: async batch => saved.push(...batch) })).json();
  assert.equal((await run()).added, 1);
  assert.equal(saved[0].videos.length, 5);
  assert.deepEqual(await run(), { added: 0, skipped: ['A'], warnings: [] });
});

test('one no shot ends review, clears the shortlist and sorts the entry last for everyone', async () => {
  const code = '123456789ABC';
  const row = { code, shortlisted: true, scores: { [fingerprint(reviewer.email)]: 9 } };
  const ref = { firestore: { runTransaction: fn => fn({
    get: async () => ({ exists: true, get: key => row[key] }),
    update: (_, patch) => Object.assign(row, patch),
  }) } };
  const call = (body, email = reviewer.email) => results(new Request(reviewUrl, {
    method: body ? 'PATCH' : 'GET', headers: { Authorization: 'Bearer test' },
    body: JSON.stringify(body),
  }), async () => ({ ...reviewer, email }), async () => [row, { code: 'ABCDEF012345' }],
  (change, id, name) => saveScore(change, id, name, ref), reviewers, emptyTeam);
  const reject = { code, action: 'noShot' };
  assert.equal((await call(reject, 'outsider@example.org')).status, 403);
  assert.equal((await call(reject, 'other@example.org')).status, 204);
  assert.equal(row.shortlisted, false);
  assert.equal((await call({ code, action: 'shortlist', shortlisted: true })).status, 409);
  assert.equal((await call({ code, score: 10 })).status, 409);
  const [active, out] = await (await call()).json();
  assert.equal(active.noShot, false);
  assert.equal(out.code, code);
  assert.equal(out.noShot, true);
  assert.equal(out.myScore, 9);
  assert.equal(out.rejectedBy, undefined);
});

test('import keeps partial and shared samples, reports invalid fields and skips repeat uploads', async () => {
  const saved = [];
  const run = rows => results(new Request(reviewUrl, { method: 'PATCH', headers: { Authorization: 'Bearer x' },
    body: JSON.stringify({ action: 'import', rows }) }), async () => reviewer, async () => saved, assert.fail, reviewers,
    { ...emptyTeam, importRows: async batch => saved.push(...batch) });
  const rows = [
    { label: 'A', videos: [null, videos[0], null], hourlyRate: null, note: 'See https://example.com/8650419' },
    { label: 'B', videos: [videos[0], videos[0]] },
    { label: 'C', videos: [null, null, null] },
  ];
  const invalid = await run([...rows, { label: 'D', videos: ['bad'], hourlyRate: -1 }]);
  assert.equal(invalid.status, 400);
  const { errors } = await invalid.json();
  assert.match(errors.join(' '), /Row 4 \(D\).*Video 1.*hourlyRate/);
  assert.equal(saved.length, 0);
  const result = await (await run(rows)).json();
  assert.equal(result.added, 3);
  assert.equal(result.warnings.length, 4);
  assert.deepEqual(saved[0].videos, rows[0].videos);
  assert.equal(saved[0].hourlyRate, null);
  assert.equal((await (await run(rows)).json()).added, 0);
});

test('review traffic has a separate budget and cannot submit public applications', async () => {
  const { default: review, config } = await import('../netlify/functions/editor-reviews.mjs');
  const { config: form } = await import('../netlify/functions/editor-applications.mjs');
  assert.equal(form.rateLimit.windowLimit, 10);
  assert.equal(config.path, '/api/editor-reviews');
  assert.deepEqual(config.rateLimit, { windowLimit: 300, windowSize: 60, aggregateBy: ['ip'] });
  for (const method of ['GET', 'PATCH', 'POST']) {
    const response = await review(new Request('https://example.org' + config.path, { method }));
    assert.equal(response.status, method === 'POST' ? 405 : 401);
  }
});

test('new reviewers get highest team averages first even for Golden Tickets', async () => {
  const peer = fingerprint('other@example.org');
  const rows = [false, true].flatMap(shortlisted => [null, 4, 9].map(score => ({
    shortlisted, code: String(score), scores: score ? { [peer]: score } : {},
  })));
  const entries = await (await results(new Request(reviewUrl, { headers: { Authorization: 'Bearer x' } }),
    async () => reviewer, async () => rows, assert.fail, reviewers, emptyTeam)).json();
  for (const ticket of [false, true]) {
    assert.deepEqual(entries.filter(e => e.shortlisted === ticket).map(e => e.code), ['9', '4', 'null']);
  }
  assert.ok(entries.every(e => !('average' in e) && !e.peers.length));
});
