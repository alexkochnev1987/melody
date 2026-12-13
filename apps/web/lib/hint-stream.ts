import type { HumorStyle } from './humor-style';

export type HintResult = { index: number; hints: string[]; needsReview: boolean; warning?: string; sourceUrl?: string };
export type HintStreamEvent = { type: 'batch'; songs: HintResult[] } | { type: 'done' } | { type: 'error'; error: string };
type HintRequest = {
  workflowId?: string;
  operationId?: string;
  songs: { title: string; artist: string; category: string }[];
  style?: HumorStyle;
  humorBrief?: string;
};
const pendingHintAttempts=new Map<string,string>();

export async function consumeHintStream(
  body: ReadableStream<Uint8Array>,
  onBatch: (songs: HintResult[]) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;
  function handle(line: string) {
    if (!line.trim()) return;
    const event = JSON.parse(line) as HintStreamEvent;
    if (event.type === 'batch') onBatch(event.songs);
    else if (event.type === 'error') throw new Error(event.error);
    else if (event.type === 'done') done = true;
    else throw new Error('Неизвестный ответ сервера');
  }
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) handle(line);
    }
    buffer += decoder.decode();
    handle(buffer);
    if (!done) throw new Error('Генерация прервана. Готовые подсказки сохранены.');
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function requestHints(
  input: HintRequest,
  onBatch: (songs: HintResult[]) => void,
): Promise<void> {
  const fingerprint=JSON.stringify({...input,operationId:undefined});
  const operationId=input.operationId??pendingHintAttempts.get(fingerprint)??crypto.randomUUID();
  pendingHintAttempts.set(fingerprint,operationId);
  const res = await fetch('/api/hints', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, operationId }),
  });
  if (!res.ok) {
    if(res.status!==409)pendingHintAttempts.delete(fingerprint);
    const data = await res.json().catch(() => null);
    throw new Error(data?.error || 'Не удалось создать подсказки');
  }
  if (!res.body) throw new Error('Сервер не вернул подсказки');
  await consumeHintStream(res.body, onBatch);
  pendingHintAttempts.delete(fingerprint);
}
