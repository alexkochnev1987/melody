import { createHintReviewer } from '@/lib/ai-game/hint-generator';
import { z } from 'zod';
import { getAuth } from '@/lib/auth';
import { acquireAI, AIAdmissionError } from '@/lib/ai-game/admission';
import { runHintBatches } from '@/lib/hint-pipeline';
import type { HintStreamEvent } from '@/lib/hint-stream';
import { humorStyleSchema } from '@/lib/humor-style';

export const maxDuration = 300;

const input = z.object({
  workflowId: z.string().uuid().optional(),
  style: humorStyleSchema.default('conversational'),
  humorBrief: z.string().trim().max(300).default(''),
  songs: z.array(z.object({
    title: z.string().trim().min(1).max(120),
    artist: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(60),
  })).min(1).max(30),
});

export async function POST(req: Request) {
  let release: (() => Promise<void>) | undefined;
  try {
    const session = await (await getAuth()).api.getSession({ headers: req.headers });
    if (!session) return Response.json({ error: 'Для AI-подсказок войдите через Google' }, { status: 401 });
    const { songs, style, humorBrief, workflowId } = input.parse(await req.json());
    if (!process.env.OPENAI_API_KEY) return Response.json({ error: 'Не настроен OPENAI_API_KEY' }, { status: 503 });
    release = await acquireAI(session.user.id, workflowId);
    const disconnect = new AbortController();
    const signal = AbortSignal.any([req.signal, disconnect.signal, AbortSignal.timeout(270000)]);
    const review = createHintReviewer(process.env.OPENAI_API_KEY, style, humorBrief);
    const encoder = new TextEncoder();
    const streamSignal = signal;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let succeeded = 0;
        let hadProviderError = false;
        const emit = (event: HintStreamEvent) => {
          if (!disconnect.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        };
        try {
          await runHintBatches(songs, streamSignal, review, results => {
            succeeded += results.filter(result => result.hints.length === 1).length;
            emit({ type: 'batch', songs: results });
          }, error => {
            hadProviderError = true;
            console.error('Hint batch failed:', error instanceof Error ? error.name : 'UnknownError');
          });
          // A complete search may find no verified facts. Each song's warning
          // is the result in that case, not a transport failure.
          if (streamSignal.aborted && !disconnect.signal.aborted) {
            emit({ type: 'error', error: 'Генерация прервана. Готовые подсказки сохранены.' });
          } else if (hadProviderError && !succeeded) {
            emit({ type: 'error', error: 'AI не завершил поиск подсказок. Можно повторить или ввести текст вручную.' });
          } else {
            emit({ type: 'done' });
          }
        } catch (error) {
          console.error('AI hints stream failed:', error);
          emit({ type: 'error', error: 'Генерация прервана. Готовые подсказки сохранены.' });
        } finally {
          await release?.();
          release = undefined;
          if (!disconnect.signal.aborted) controller.close();
        }
      },
      cancel() { disconnect.abort(); },
    });
    return new Response(stream, { headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) {
    await release?.();
    if (error instanceof AIAdmissionError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) return Response.json({ error: 'Выберите от 1 до 30 песен с названием, артистом и категорией' }, { status: 400 });
    console.error('AI hints generation failed:', error);
    return Response.json({ error: 'Не удалось создать подсказки. Попробуйте ещё раз.' }, { status: 502 });
  }
}
