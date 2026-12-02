import { z } from 'zod';
import { getAuth } from '@/lib/auth';
import { finishAIWorkflow } from '@/lib/ai-game/admission';

export async function POST(req: Request) {
  try {
    const session = await (await getAuth()).api.getSession({ headers: req.headers });
    if (!session) return Response.json({ error: 'Сначала войдите в аккаунт.' }, { status: 401 });
    const parsed = z.object({ workflowId: z.string().uuid() }).safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: 'Некорректная генерация.' }, { status: 400 });
    await finishAIWorkflow(session.user.id, parsed.data.workflowId);
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('AI workflow close failed:', error instanceof Error ? error.name : 'UnknownError');
    return Response.json({ error: 'Не удалось закрыть генерацию. Блокировка снимется автоматически.' }, { status: 502 });
  }
}
