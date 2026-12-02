import { test } from 'node:test';
import assert from 'node:assert/strict';
import { songSelectionSchema, selectDistinctSongs } from './ai-game/song-selection.ts';
import { suitableVideoDuration } from './youtube.ts';

test('category selection overrides AI labels, rejects invalid and duplicate tracks', () => {
  const input = songSelectionSchema.parse({ prompt: 'Хиты 2000-х', category: 'Дискотека', count: 2, existingSongs: [{ title: 'Song', artist: 'Artist' }] });
  const result = selectDistinctSongs([
    { title: ' song ', artist: 'ARTIST', category: 'x' },
    { title: '', artist: 'Artist', category: 'x' },
    { title: ' New ', artist: 'Band', category: 'x' },
    { title: 'NEW', artist: 'band', category: 'x' },
    { title: 'Other', artist: 'Band', category: null },
    { title: 'Excess', artist: 'Band', category: null },
  ], input);
  assert.deepEqual(result, [{ title: 'New', artist: 'Band', category: 'Дискотека' }, { title: 'Other', artist: 'Band', category: 'Дискотека' }]);
});
test('legacy generation remains valid, workflow requires a category', () => {
  assert.equal(songSelectionSchema.safeParse({ prompt: 'Хиты 2000-х', count: 5 }).success, true);
  assert.equal(songSelectionSchema.safeParse({ prompt: 'Хиты 2000-х', count: 5, workflowId: '00000000-0000-4000-8000-000000000001' }).success, false);
});
test('video duration rejects short clips and hour-long mixes', () => {
  assert.equal(suitableVideoDuration('PT3M14S'), true);
  assert.equal(suitableVideoDuration('PT45S'), false);
  assert.equal(suitableVideoDuration('PT1H'), false);
  assert.equal(suitableVideoDuration(''), false);
});
