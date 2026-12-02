import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameMetadataSchema, mergeCategories } from './ai-game/game-metadata.ts';

test('legacy sets accept absent metadata and empty categories survive without songs', () => {
  assert.deepEqual(gameMetadataSchema.parse({}), {});
  const categories = [{ title: 'Зима', musicBrief: 'Зимние хиты' }];
  assert.deepEqual(mergeCategories(categories, []), categories);
  assert.deepEqual(mergeCategories(categories, [{ category: 'зима' }, { category: 'Рок' }, {}]),
    [...categories, { title: 'Рок', musicBrief: '' }, { title: 'Разное', musicBrief: '' }]);
});
test('rejects duplicate category labels and excessive briefs', () => {
  assert.equal(gameMetadataSchema.safeParse({ categories: [{ title: 'Поп' }, { title: ' поп ' }] }).success, false);
  assert.equal(gameMetadataSchema.safeParse({ music_brief: 'x'.repeat(501) }).success, false);
});
