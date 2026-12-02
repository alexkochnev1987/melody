import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  acceptCategorySuggestions,
  categorySuggestionInputSchema,
  generatedCategoriesSchema,
} from './ai-game/categories.ts';

const input = categorySuggestionInputSchema.parse({
  musicBrief: 'Знакомые хиты 1990–2010-х',
  count: 2,
  existingCategories: ['Поп'],
});

test('validates request and applies defaults', () => {
  assert.equal(categorySuggestionInputSchema.safeParse({ musicBrief: 'abc', count: 2 }).success, false);
  assert.equal(categorySuggestionInputSchema.safeParse({ musicBrief: 'Хиты 2000-х', count: 11 }).success, false);
  assert.equal(categorySuggestionInputSchema.parse({ musicBrief: 'Хиты 2000-х' }).count, 6);
});

test('provider wire schema has required fields and no length constraints', () => {
  const wire = z.toJSONSchema(generatedCategoriesSchema);
  const categories = wire.properties?.categories;
  assert.ok(categories && typeof categories === 'object');
  const items = categories.items;
  assert.ok(items && typeof items === 'object' && !Array.isArray(items));
  assert.deepEqual([...(items.required ?? [])].sort(), ['musicBrief', 'title']);
  assert.equal(items.additionalProperties, false);
  assert.equal(JSON.stringify(wire).includes('"maxLength"'), false);
});

test('rejects duplicates and malformed entries, reports partial completion', () => {
  const result = acceptCategorySuggestions({ categories: [
    { title: ' ПОП ', musicBrief: 'Популярная музыка' },
    { title: ' Рок ', musicBrief: 'Известные рок-хиты' },
    { title: 'рок', musicBrief: 'Другой жанр' },
    { title: 'Зима', musicBrief: ' ' },
    { title: 'x'.repeat(61), musicBrief: 'Известные песни' },
  ] }, input);
  assert.deepEqual(result, {
    categories: [{ title: 'Рок', musicBrief: 'Известные рок-хиты' }],
    missing: 1,
  });
});

test('does not overfill the requested category count', () => {
  const result = acceptCategorySuggestions({ categories: [
    { title: 'Рок', musicBrief: 'Известные рок-хиты' },
    { title: 'Зима', musicBrief: 'Зимние песни' },
    { title: 'Лето', musicBrief: 'Летние песни' },
  ] }, input);
  assert.deepEqual(result.categories.map(category => category.title), ['Рок', 'Зима']);
  assert.equal(result.missing, 0);
});
