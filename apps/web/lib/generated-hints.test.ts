import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { cleanGeneratedHint, generatedHintsSchema } from './generated-hints.ts';

test('provider output expects exactly one string field per song', () => {
  const wireSchema = z.toJSONSchema(generatedHintsSchema);
  const json = JSON.stringify(wireSchema);
  for (const forbidden of ['prefixItems', 'minItems', 'maxItems', 'minLength', 'maxLength', 'first', 'second', 'third']) {
    assert.equal(json.includes(`"${forbidden}"`), false, `Unexpected schema field: ${forbidden}`);
  }
  assert.equal((wireSchema as { type?: string }).type, 'object');
  const hint = 'На вечеринке не хватает часов.';
  assert.deepEqual(generatedHintsSchema.parse({ songs: [{ index: 0, hint }] }), { songs: [{ index: 0, hint }] });
  assert.equal(generatedHintsSchema.safeParse({ songs: [{ index: 0, hints: { first: hint } }] }).success, false);
});

test('one hint is trimmed; invalid, non-Russian and spoiler hints are rejected', () => {
  const hint = 'На вечеринке не хватает часов.';
  assert.equal(cleanGeneratedHint('  '+hint+' ', 'Hung Up', 'Madonna'), hint);
  for (const invalid of [undefined, '', 'т'.repeat(221), 'Only English', 'MADONNA снова танцует', 'Речь про Hung-Up.']) {
    assert.equal(cleanGeneratedHint(invalid, 'Hung Up', 'Madonna'), null);
  }
});
