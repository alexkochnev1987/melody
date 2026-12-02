import { getAuth } from '@/lib/auth';
import { acquireAI, AIAdmissionError } from '@/lib/ai-game/admission';
import { categorySuggestionInputSchema } from '@/lib/ai-game/categories';
import { suggestCategories } from '@/lib/ai-game/category-generator';

export const maxDuration = 60;

export async function POST(req: Request) {
  let release: (() => Promise<void>) | undefined;
  try {
    const session = await (await getAuth()).api.getSession({ headers: req.headers });
    if (!session) return Response.json({ error: 'Войдите через Google.' }, { status: 401 });
    const parsed = categorySuggestionInputSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: 'Проверьте музыкальный запрос и количество категорий.' }, { status: 400 });
    const key = process.env.OPENAI_API_KEY;
    if (!key) return Response.json({ error: 'Не настроен OPENAI_API_KEY.' }, { status: 503 });
    release = await acquireAI(session.user.id);
    const result = await suggestCategories(parsed.data, key, req.signal);
    if (!result.categories.length) return Response.json({ error: 'AI не предложил подходящих категорий. Уточните запрос.' }, { status: 502 });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AIAdmissionError) return Response.json({ error: error.message }, { status: error.status });
    console.error('Category generation failed:', error instanceof Error ? error.name : 'UnknownError');
    return Response.json({ error: 'Не удалось подобрать категории. Попробуйте позже.' }, { status: 502 });
  } finally { await release?.(); }
}
