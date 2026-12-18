import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, results } from '../netlify/functions/editor-applications.mjs';

const videos = [1, 2, 3].map(i => 'https://example.com/' + i);
const request = body => new Request('https://example.org/api/editor-applications', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ' Alex ', email: 'alex@example.org', ...body }),
});

test('only confirms after writing the matching code and all four fields', async () => {
  let row;
  const response = await handle(request({ videos, note: ' Climate stories ' }), values => { row = values; });
  assert.equal(response.status, 201);
  assert.equal(row.code, (await response.json()).code);
  assert.deepEqual(row.videos, videos);
  assert.equal(row.name, 'Alex');
  assert.equal(row.email, 'alex@example.org');
  assert.equal(row.note, "Climate stories");
});

test('rejects invalid submissions before writing', async () => {
  for (const body of [
    { videos, name: ' ', note: 'Hi' },
    { videos, email: 'invalid', note: 'Hi' },
    { videos, note: ' ' },
    { videos: videos.slice(1), note: 'Hi' },
    ...[videos[1], 'javascript:alert(1)', 'https://'].map(value => ({ videos: [value, ...videos.slice(1)], note: 'Hi' })),
  ]) assert.equal((await handle(request(body), assert.fail)).status, 400);
});

test('reports storage failure', async () => {
  assert.equal((await handle(request({ videos, note: 'Hi' }), () => Promise.reject(new Error()))).status, 503);
});

test('only verified Studio admins can read applications', async () => {
  const url = 'https://example.org/api/editor-applications';
  const req = new Request(url, { headers: { Authorization: 'Bearer token' } });
  assert.equal((await results(new Request(url), assert.fail, assert.fail)).status, 401);
  assert.equal((await results(req, async () => { throw new Error(); }, assert.fail)).status, 401);
  assert.equal((await results(req, async () => ({}), assert.fail)).status, 403);
  const response = await results(req, async () => ({ studioAdmin: true }), async () => [{ videos }]);
  assert.deepEqual(await response.json(), [{ videos }]);
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('Upwork submissions do not collect email', async () => {
  let saved;
  const body = { videos, note: 'Nature', source: 'upwork', email: undefined };
  assert.equal((await handle(request(body), row => { saved = row; })).status, 201);
  assert.equal(saved.email, undefined);
  assert.equal((await handle(request({ ...body, source: 'direct' }), assert.fail)).status, 400);
});
