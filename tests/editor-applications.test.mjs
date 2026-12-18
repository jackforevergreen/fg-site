import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../netlify/functions/editor-applications.mjs';

const videos = [1, 2, 3].map(i => 'https://example.com/' + i);
const request = body => new Request('https://example.org/api/editor-applications', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('only confirms after writing the matching code and all four fields', async () => {
  let row;
  const response = await handle(request({ videos, note: ' Climate stories ' }), values => { row = values; });
  assert.equal(response.status, 201);
  assert.deepEqual(row.slice(1), [(await response.json()).code, ...videos, 'Climate stories']);
});

test('rejects invalid submissions before writing', async () => {
  for (const body of [
    { videos, note: ' ' },
    { videos: videos.slice(1), note: 'Hi' },
    ...[videos[1], 'javascript:alert(1)', 'https://'].map(value => ({ videos: [value, ...videos.slice(1)], note: 'Hi' })),
  ]) assert.equal((await handle(request(body), assert.fail)).status, 400);
});

test('reports storage failure', async () => {
  assert.equal((await handle(request({ videos, note: 'Hi' }), () => Promise.reject(new Error()))).status, 503);
});
