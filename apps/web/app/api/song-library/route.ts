import { getAuth } from '@/lib/auth';
import { database } from '@/lib/db';
import { confirmLibrarySongs, searchLibrary } from '@/lib/song-library';
import { z } from 'zod';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

const cursorSchema = z.tuple([z.string().max(120), z.string().max(120), z.string().regex(/^[A-Za-z0-9_-]{11}$/)]);

function readCursor(raw: string | null) {
  if (!raw || raw.length > 1500) return undefined;
  try {
    const cursor = cursorSchema.safeParse(JSON.parse(raw));
    if (cursor.success) return cursor.data;
  } catch {
    return undefined;
  }
}

export async function GET(req: Request) {
  const headers = req.headers;
  const session = await (await getAuth()).api.getSession({ headers });
  if (!session) return json({ error: 'Войди, чтобы открыть каталог.' }, 401);
  const params = new URL(req.url).searchParams;
  const query = (params.get('q') ?? '').trim();
  const offset = Number(params.get('offset') ?? '0');
  const year = params.has('year') ? Number(params.get('year')) : undefined;
  const category = params.get('category')?.trim() || undefined;
  const cursorParam = params.get('after');
  const cursor = readCursor(cursorParam);
  if (query.length > 120 || !Number.isSafeInteger(offset) || offset < 0 || offset > 5000 ||
    (category && category.length > 60) || (cursorParam !== null && (!cursor || offset !== 0)) ||
    (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2100))) {
    return json({ error: 'Проверь параметры поиска.' }, 400);
  }
  try {
    return json(await searchLibrary(await database(), session.user.id, query, params.get('mine') === '1', offset, year, category, cursor));
  } catch {
    return json({ error: 'Не удалось загрузить каталог. Попробуй позже.' }, 503);
  }
}

export async function POST(req: Request) {
  const session = await (await getAuth()).api.getSession({ headers: req.headers });
  if (!session) return json({ error: 'Войди, чтобы открыть каталог.' }, 401);
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return json({ error: 'Ожидается JSON.' }, 415);
  const body: unknown = await req.json().catch(() => null);
  const ids = body && typeof body === 'object' && 'youtubeIds' in body ? body.youtubeIds : null;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(id))) {
    return json({ error: 'Проверь список песен.' }, 400);
  }
  try {
    return json(await confirmLibrarySongs(await database(), [...new Set<string>(ids)], process.env.YOUTUBE_API_KEY));
  } catch {
    return json({ error: 'YouTube не ответил. Попробуй добавить песню позже.' }, 503);
  }
}
