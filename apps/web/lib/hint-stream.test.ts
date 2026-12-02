import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consumeHintStream, type HintResult } from './hint-stream.ts';

const result: HintResult = { index: 4, hints: ['Первая шутка', 'Вторая шутка', 'Третья шутка'], needsReview: true };
function stream(text: string) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
      controller.close();
    },
  });
}

test('reads fragmented UTF-8 batches and final marker', async () => {
  const received: HintResult[] = [];
  await consumeHintStream(stream(JSON.stringify({ type: 'batch', songs: [result] }) + '\n{"type":"done"}\n'), batch => received.push(...batch));
  assert.deepEqual(received, [result]);
});

test('preserves received batches and reports a truncated stream', async () => {
  const received: HintResult[] = [];
  await assert.rejects(consumeHintStream(stream(JSON.stringify({ type: 'batch', songs: [result] }) + '\n'), batch => received.push(...batch)), /прервана/);
  assert.deepEqual(received, [result]);
});

test('reports server failure', async () => {
  await assert.rejects(consumeHintStream(stream('{"type":"error","error":"Ошибка"}\n'), () => assert.fail('Unexpected batch')), /Ошибка/);
});
