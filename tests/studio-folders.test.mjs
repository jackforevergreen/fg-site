import assert from 'node:assert/strict';
import test from 'node:test';
import { folderNumber, folderQueue, orderSlides, publicationSlides } from '../netlify/studio/folders.mjs';

test('1176 is one carousel, with the headline first and an independent X order', () => {
  assert.equal(folderNumber('1176 Incredible Size Difference in Ocean Species'), 1176);
  const source = ['comparison photo', 'headline photo'];
  const { slideOrder, slides } = orderSlides(source, 1);
  assert.deepEqual(slideOrder, [1, 0]);
  const post = { folderNumber: 1176, slides, xOrder: [1, 0] };
  assert.deepEqual(publicationSlides(post, 'instagram'), ['headline photo', 'comparison photo']);
  assert.deepEqual(publicationSlides(post, 'x'), source);
  assert.equal(folderQueue([post], '2026-12-07', 1176).today.length, 1);
});

test('folder selection backfills skips and leaves sent posts in history', () => {
  const queue = folderQueue([
    { folderNumber: 1178 }, { folderNumber: 1176, state: 'skipped' }, { folderNumber: 1177 },
    { folderNumber: 1175, dispatchDay: '2026-12-07' }, { folderNumber: 1174, dispatchDay: '2026-12-06' },
    { folderNumber: 1179 }, { folderNumber: 1180 },
  ], '2026-12-07', 1176);
  assert.deepEqual(queue.today.map(post => post.folderNumber), [1175, 1177, 1178]);
  assert.deepEqual(queue.upcoming.map(post => post.folderNumber), [1179, 1180]);
  const slides = [0, 1, 2, 3, 4, 5];
  assert.deepEqual(publicationSlides({ slides }, 'x'), [0, 1, 2, 3]);
  assert.deepEqual(publicationSlides({ slides, xOrder: [4, 2, 5, 0] }, 'x'), [4, 2, 5, 0]);
  assert.deepEqual(publicationSlides({ slides, xOrder: [4, 2, 5, 0] }, 'facebook'), slides);
});
