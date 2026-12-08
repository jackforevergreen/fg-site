import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogResult, estimateSeconds, LEASE_MS, nextJob, scriptUpdate, shortDraft, writeResult,
} from '../netlify/studio/shorts.mjs';

test('the worker gets the oldest queued job, or one whose worker went quiet', () => {
  const now = 10_000_000;
  const jobs = [
    { id: 'b', state: 'queued', createdAt: 300 },
    { id: 'a', state: 'claimed', createdAt: 100, heartbeatAt: now - 1000 },
    { id: 'c', state: 'queued', createdAt: 200 },
  ];
  assert.equal(nextJob(jobs, now).id, 'c');
  jobs[1].heartbeatAt = now - LEASE_MS - 1;
  assert.equal(nextJob(jobs, now).id, 'a');
  assert.equal(nextJob([{ id: 'x', state: 'done', createdAt: 1 }], now), null);
});

test('script edits follow draft → approved, with version checks', () => {
  const script = { version: 1, state: 'draft', title: 'Old', hook: 'Hook', narration: 'one two three four five' };
  const saved = scriptUpdate(script, { version: 1, operation: 'save', narration: 'a b c d e f g h i j' }, 'u', 5);
  assert.equal(saved.version, 2);
  assert.equal(saved.estimatedSeconds, 4);
  assert.equal(saved.state, undefined);
  const approved = scriptUpdate({ ...script, ...saved }, { version: 2, operation: 'approve' }, 'u', 6);
  assert.equal(approved.state, 'approved');
  assert.throws(() => scriptUpdate({ ...script, ...saved }, { version: 1, operation: 'approve' }, 'u', 6), /changed/);
  assert.throws(() => scriptUpdate({ ...script, state: 'approved' }, { version: 1, operation: 'save' }, 'u', 6), /cannot/);
  assert.equal(scriptUpdate({ ...script, state: 'approved' }, { version: 1, operation: 'reopen' }, 'u', 6).state, 'draft');
});

test('worker results are validated before they are stored', () => {
  const draft = {
    title: 'The $100 Rolex', hook: 'You can buy a fake Rolex for $100.', narration: 'You can buy a fake Rolex for $100 on Canal Street.',
    targetSeconds: 30, why: 'Concrete number in the first line.', beats: [{ text: 'Rolex table', sourceStart: 3.5, sourceEnd: 6 }],
  };
  assert.ok(shortDraft.safeParse(draft).success);
  assert.ok(!shortDraft.safeParse({ ...draft, beats: [{ text: 'x', sourceStart: 6, sourceEnd: 3 }] }).success);
  assert.ok(!writeResult.safeParse({ scripts: [] }).success);
  const catalog = {
    summary: { duration: 420.6, clipCount: 40, shotCount: 120, matchedShots: 110, wordCount: 900, transcriber: 'faster-whisper' },
    segments: [{ t0: 0, t1: 2.5, text: 'This is Canal Street' }], warnings: [],
  };
  assert.ok(catalogResult.safeParse(catalog).success);
  assert.ok(!catalogResult.safeParse({ ...catalog, segments: [{ t0: 0, t1: 1, text: 'x'.repeat(2001) }] }).success);
  assert.equal(estimateSeconds('  '), 0);
});
