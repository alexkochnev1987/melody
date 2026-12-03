import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { cleanGeneratedCategory, generatedSongsSchema } from './generated-songs.ts';

test('song output schema requires every property and permits null category and difficulty', () => {
  const wire = z.toJSONSchema(generatedSongsSchema);
  const songs = wire.properties?.songs;
  assert.ok(songs && typeof songs === 'object');
  const item = songs.items;
  assert.ok(item && typeof item === 'object' && !Array.isArray(item));
  assert.ok(item.required && item.properties);
  assert.deepEqual([...item.required].sort(), Object.keys(item.properties).sort());
  assert.equal(item.additionalProperties, false);
  assert.equal(JSON.stringify(wire).includes('"maxLength"'), false);
  const song = { title: 'Song', artist: 'Artist', youtubeUrl: null };
  assert.equal(generatedSongsSchema.safeParse({ songs: [song] }).success, false);
  assert.equal(generatedSongsSchema.safeParse({ songs: [{ ...song, category: null, difficulty: null }] }).success, true);
});

test('category validation happens after generation', () => {
  assert.equal(cleanGeneratedCategory(' Поп '), 'Поп');
  assert.equal(cleanGeneratedCategory(null), 'Разное');
  assert.equal(cleanGeneratedCategory('  '), 'Разное');
  assert.equal(cleanGeneratedCategory('x'.repeat(61)), 'Разное');
});
