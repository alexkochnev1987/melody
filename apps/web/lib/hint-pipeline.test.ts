import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateHintBatch, runHintBatches } from './hint-pipeline.ts';

const song = { title: 'Hung Up', artist: 'Madonna', category: 'Поп' };
const valid = 'Часы опять подвели.';

test('only missing or invalid hints are retried', async () => {
  let calls = 0;
  const results = await generateHintBatch([song, song], 5, new AbortController().signal, async pending => {
    calls++;
    if (calls === 1) return [
      { index: 5, hint: valid },
      { index: 6, hint: 'Madonna' },
    ];
    assert.deepEqual(pending.map(p => p.index), [6]);
    return [{ index: 6, hint: valid }];
  });
  assert.equal(calls, 2);
  assert.deepEqual(results.map(r => r.hints), [[valid], [valid]]);
});

test('rejects duplicate indices and limits retries to three', async () => {
  let calls = 0;
  const results = await generateHintBatch([song], 0, new AbortController().signal, async () => {
    calls++;
    return [{ index: 0, hint: valid }, { index: 0, hint: valid }];
  });
  assert.equal(calls, 3);
  assert.deepEqual(results[0].hints, []);
  assert.ok(results[0].warning);
});

test('runs at most two batches concurrently and publishes each index once', async () => {
  let active = 0;
  let peak = 0;
  const indices: number[] = [];
  await runHintBatches(Array.from({ length: 13 }, () => song), new AbortController().signal, async pending => {
    assert.ok(pending.length <= 5);
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return pending.map(p => ({ index: p.index, hint: valid }));
  }, batch => indices.push(...batch.map(r => r.index)), error => { throw error; });
  assert.equal(peak, 2);
  assert.deepEqual(indices.sort((a, b) => a - b), Array.from({ length: 13 }, (_, i) => i));
});

test('stops issuing new model requests when aborted', async () => {
  const controller = new AbortController();
  let calls = 0;
  const results = await generateHintBatch([song], 0, controller.signal, async () => {
    calls++;
    controller.abort();
    throw new Error('aborted');
  });
  assert.equal(calls, 1);
  assert.deepEqual(results[0].hints, []);
});
