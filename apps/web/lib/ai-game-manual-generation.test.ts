import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runManualGeneration, categoryTarget, type CategoryJob, type EditorTrack } from './ai-game/manual-generation.ts';

const jobs: CategoryJob[] = [
  { category: { title: 'Рок', musicBrief: 'Хиты' }, count: 2, points: 20 },
  { category: { title: 'Поп', musicBrief: 'Танцы' }, count: 1, points: 10 },
];
const existing: EditorTrack[] = [{ title: 'Old', artist: 'Band', youtubeId: 'abcdefghijk', points: 10, category: 'Рок' }];
const input = { prompt: 'Хиты 2000-х', existing, jobs, style: 'conversational' as const, humorBrief: '', workflowId: 'test' };
test('category target respects existing tracks and saved target', () => {
  assert.equal(categoryTarget(jobs[0].category, existing), 6);
  assert.equal(categoryTarget({ ...jobs[0].category, targetCount: 8 }, existing), 8);
});
test('category workflow adds partial results, excludes duplicates and hints only verified new songs', async () => {
  const additions: EditorTrack[] = [];
  const hintIndices: number[] = [];
  let finished = 0;
  let calls = 0;
  const result = await runManualGeneration(input, {
    search: async request => {
      calls++;
      if (calls === 1) return { songs: [
        { title: 'Old', artist: 'Band', youtubeId: 'abcdefghijk' },
        { title: 'New', artist: 'Band', youtubeId: '12345678901', points: 70 },
        { title: 'No video', artist: 'Band', youtubeId: '' },
      ] };
      assert.equal(request.existingSongs.length, 3);
      throw new Error('Временно недоступно');
    },
    hints: async (request, onBatch) => {
      assert.equal(request.songs.length, 1);
      assert.equal(request.songs[0].title, 'New');
      onBatch([{ index: 0, hints: ['a','b','c'], needsReview: true }]);
    },
    finish: async () => { finished++; },
  }, {
    onSongs: songs => additions.push(...songs),
    onHints: updates => hintIndices.push(...updates.map(update => update.index)),
    onProgress: () => {},
  });
  assert.equal(finished, 1);
  assert.equal(result.added, 2);
  assert.equal(result.missingVideos, 1);
  assert.equal(result.hintsReady, 1);
  assert.equal(additions[0].points, 70);
  assert.equal(additions[1].points, 20);
  assert.equal(existing[0].points, 10);
  assert.deepEqual(hintIndices, [1]);
  assert.match(result.errors[0], /Временно недоступно/);
});
test('hint stream failure keeps received batches and closes workflow', async () => {
  let finished = false;
  const result = await runManualGeneration({ ...input, jobs: [jobs[0]] }, {
    search: async () => ({ songs: [{ title: 'A', artist:'B', youtubeId:'12345678901' },{ title: 'C', artist:'D', youtubeId:'12345678902' }] }),
    hints: async (_request, onBatch) => { onBatch([{ index:0, hints:['a','b','c'], needsReview:true }]); throw new Error('Обрыв'); },
    finish: async () => { finished = true; },
  }, { onSongs: () => {}, onHints: () => {}, onProgress: () => {} });
  assert.equal(finished, true);
  assert.equal(result.hintsReady, 1);
  assert.equal(result.added, 2);
  assert.match(result.errors[0], /Обрыв/);
});
