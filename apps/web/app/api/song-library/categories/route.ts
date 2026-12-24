import { getAuth } from '@/lib/auth';
import { database } from '@/lib/db';
import { listLibraryCategories } from '@/lib/song-library';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(req: Request) {
  const headers = req.headers;
  const session = await (await getAuth()).api.getSession({ headers });
  if (!session) return json({ error: 'Войди, чтобы открыть каталог.' }, 401);

  const mine = new URL(req.url).searchParams.get('mine') === '1';
  try {
    return json({ categories: await listLibraryCategories(await database(), session.user.id, mine) });
  } catch {
    return json({ error: 'Не удалось загрузить категории.' }, 503);
  }
}
