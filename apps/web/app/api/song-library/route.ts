import { getAuth } from '@/lib/auth';
import { database } from '@/lib/db';
import { confirmLibrarySongs, confirmOwnedLibrarySongs, searchLibrary } from '@/lib/song-library';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(req: Request) {
  const session = await (await getAuth()).api.getSession({ headers: req.headers });
  if (!session) return json({ error: 'Войди, чтобы открыть каталог.' }, 401);
  const params = new URL(req.url).searchParams;
  const query = (params.get('q') ?? '').trim();
  const offset = Number(params.get('offset') ?? '0');
  const year = params.has('year') ? Number(params.get('year')) : undefined;
  if (query.length > 120 || !Number.isSafeInteger(offset) || offset < 0 || offset > 5000 ||
    (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2100))) {
    return json({ error: 'Проверь параметры поиска.' }, 400);
  }
  try {
    return json(await searchLibrary(await database(), session.user.id, query, params.get('mine') === '1', offset, year));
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
    const db = await database();
    const key = process.env.YOUTUBE_API_KEY;
    const listed = await confirmLibrarySongs(db, [...new Set<string>(ids)], key);
    const personal = await confirmOwnedLibrarySongs(db, session.user.id, listed.unavailable, key);
    return json({ verified: [...listed.verified, ...personal.verified], unavailable: personal.unavailable, retry: [...listed.retry, ...personal.retry] });
  } catch {
    return json({ error: 'YouTube не ответил. Попробуй добавить песню позже.' }, 503);
  }
}
