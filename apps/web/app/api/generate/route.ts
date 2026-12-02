import { APICallError } from 'ai';
import { generateSongs } from '@/lib/ai-game/song-generator';
import { songSelectionSchema } from '@/lib/ai-game/song-selection';
import { acquireAI, AIAdmissionError } from '@/lib/ai-game/admission';
import { parse } from 'dotenv';
import { readFile } from 'node:fs/promises';
import { getAuth } from '@/lib/auth';
export const maxDuration = 240;

export async function POST(req: Request) {
  let release: (() => Promise<void>) | undefined;
  try {
    const session = await (await getAuth()).api.getSession({ headers: req.headers });
    if (!session) return Response.json({ error: 'Войдите через Google, чтобы создавать подборки.' }, { status: 401 });
    const parsed = songSelectionSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: 'Укажите от 1 до 30 песен и описание длиной от 5 до 500 символов.' }, { status: 400 });
    let key = process.env.OPENAI_API_KEY;
    if (!key && process.env.NODE_ENV === 'development') {
      try {
        const env = parse(await readFile('/Users/aliaksandrkochneu/new_year/oracle/.env'));
        key = env.OPENAI_API_KEY;
      } catch { /* Missing local key is reported without exposing file contents. */ }
    }
    if (!key) return Response.json({ error: 'Не настроен OPENAI_API_KEY.' }, { status: 503 });
    if (!process.env.YOUTUBE_API_KEY) return Response.json({ error: 'Не настроен YOUTUBE_API_KEY.' }, { status: 503 });
    release = await acquireAI(session.user.id, parsed.data.workflowId);
    const result = await generateSongs(parsed.data, key, process.env.YOUTUBE_API_KEY, AbortSignal.any([req.signal, AbortSignal.timeout(180000)]));
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AIAdmissionError) return Response.json({ error: error.message }, { status: error.status });
    const status = APICallError.isInstance(error) ? error.statusCode : undefined;
    const name = error instanceof Error ? error.name : 'UnknownError';
    console.error('Song generation failed:', { name, status });
    if (status === 429) return Response.json({ error: 'AI-сервис временно ограничил запросы. Попробуйте позже.' }, { status: 429 });
    if (status === 401 || status === 403) return Response.json({ error: 'AI-сервис недоступен из-за настроек доступа.' }, { status: 503 });
    if (status === 400) return Response.json({ error: 'AI-сервис отклонил запрос. Сообщите администратору.' }, { status: 502 });
    if (name === 'TimeoutError' || name === 'AbortError') return Response.json({ error: 'Генерация заняла слишком много времени. Попробуйте меньше песен.' }, { status: 504 });
    return Response.json({ error: 'Не удалось создать подборку. Попробуйте позже.' }, { status: 502 });
  } finally { await release?.(); }
}
