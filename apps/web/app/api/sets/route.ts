import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { database } from '@/lib/db';
import { getAuth } from '@/lib/auth';
import { createGame } from '@/lib/game';
import { songInput } from '@/lib/song-input';
import { replaceSongHints } from '@/lib/replace-song-hints';
import { gameMetadataSchema } from '@/lib/ai-game/game-metadata';
import type { EditableCategory } from '@/lib/ai-game/game-metadata';

const song = songInput;
const hintUpdate = z.object({
  index: z.number().int().min(0).max(99),
  title: z.string().min(1).max(120),
  artist: z.string().min(1).max(120),
  youtubeId: z.string().max(40),
  hints: z.array(z.string().trim().min(1).max(220)).max(3),
  introHint: z.string().trim().max(220).optional(),
});
const saveFields = gameMetadataSchema.extend({
  id: z.string().optional(), title: z.string().trim().min(1).max(100),
  description: z.string().max(500), songs: z.array(song).max(100),
});
const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('saveHints'), id: z.string().min(1), updates: z.array(hintUpdate).min(1).max(100) }),
  saveFields.extend({ action: z.literal('save') }),
  saveFields.extend({ action: z.literal('saveAndStart'), requestId: z.string().uuid(), startingPoints: z.number().int().min(1).max(100000).default(300) }),
  z.object({ action: z.literal('copy'), id: z.string().min(1) }),
  z.object({ action: z.literal('start'), id: z.string().min(1), startingPoints: z.number().int().min(1).max(100000).default(300) }),
]);
type Song = z.infer<typeof song>;
type GameSet = { id: string; owner_id: string | null; title: string; description: string; songs: Song[]; music_brief: string; categories: EditableCategory[]; starting_points: number };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(req: Request) {
  const session = await (await getAuth()).api.getSession({ headers: req.headers });
  const db = await database();
  const result = await db.query<GameSet>('SELECT id, owner_id, title, description, songs, music_brief, categories, starting_points FROM game_sets WHERE owner_id IS NULL OR owner_id = $1 ORDER BY owner_id NULLS FIRST, updated_at DESC', [session?.user.id ?? '']);
  return json({ games: result.rows, googleConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET), user: session?.user ? { id: session.user.id, name: session.user.name, email: session.user.email } : null });
}

export async function POST(req: Request) {
  try {
    const session = await (await getAuth()).api.getSession({ headers: req.headers });
    if (!session) return json({ error: 'Сначала войдите в аккаунт' }, 401);
    const body = bodySchema.parse(await req.json());
    const db = await database();
    if (body.action === 'saveHints') {
      return db.transaction(async tx => {
        const stored = (await tx.query<Pick<GameSet, 'songs'>>(
          'SELECT songs FROM game_sets WHERE id=$1 AND owner_id=$2 FOR UPDATE',
          [body.id, session.user.id],
        )).rows[0];
        if (!stored) return json({ error: 'Игра не найдена или нет доступа' }, 403);
        let updated: Song[];
        try {
          updated = replaceSongHints(stored.songs, body.updates);
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : 'Список песен изменился' }, 409);
        }
        await tx.query('UPDATE game_sets SET songs=$3, updated_at=now() WHERE id=$1 AND owner_id=$2', [
          body.id, session.user.id, JSON.stringify(updated),
        ]);
        return json({ updated: body.updates.length });
      });
    }
    if (body.action === 'save' || body.action === 'saveAndStart') {
      const owner = session.user.id;
      if (body.action === 'saveAndStart' && !body.songs.length) return json({ error: 'Добавьте хотя бы одну песню' }, 400);
      return db.transaction(async tx => {
        const fingerprint = body.action === 'saveAndStart'
          ? createHash('sha256').update(JSON.stringify(body)).digest('hex') : '';
        if (body.action === 'saveAndStart') {
          // Serialize same-account starts (not AI calls); hold only for this short transaction.
          await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['melody-start:' + owner]);
          const previous = (await tx.query<{ fingerprint: string; room: string; token: string }>(
            'SELECT s.fingerprint, r.id AS room, r.host_token AS token FROM game_set_starts s JOIN rooms r ON r.id=s.room_id WHERE s.user_id=$1 AND s.request_id=$2',
            [owner, body.requestId],
          )).rows[0];
          if (previous) return previous.fingerprint === fingerprint
            ? json({ room: previous.room, token: previous.token })
            : json({ error: 'Запрос запуска уже использован для другой версии игры' }, 409);
        }
        const id = body.id || randomUUID();
        const values = [id, owner, body.title, body.description, JSON.stringify(body.songs),
          body.music_brief ?? null, body.categories ? JSON.stringify(body.categories) : null,
          body.action === 'saveAndStart' ? body.startingPoints : body.starting_points ?? null];
        if (!body.id) {
          await tx.query(
            "INSERT INTO game_sets(id,owner_id,title,description,songs,music_brief,categories,starting_points) VALUES ($1,$2,$3,$4,$5,COALESCE($6,''),COALESCE($7::jsonb,'[]'::jsonb),COALESCE($8,300))", values,
          );
        } else {
          const result = await tx.query<{ id: string }>(
            'UPDATE game_sets SET title=$3,description=$4,songs=$5,music_brief=COALESCE($6,music_brief),categories=COALESCE($7::jsonb,categories),starting_points=COALESCE($8,starting_points),updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING id', values,
          );
          if (!result.rows.length) return json({ error: 'Игру нельзя изменить' }, 403);
        }
        if (body.action === 'save') return json({ id }, body.id ? 200 : 201);
        const room = randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
        const token = randomBytes(32).toString('base64url');
        const game = createGame(room, body.songs.map(s => ({ ...s, id: randomUUID() })), owner, body.startingPoints);
        await tx.query('INSERT INTO rooms(id,host_token,state) VALUES ($1,$2,$3)', [room, token, JSON.stringify(game)]);
        await tx.query('INSERT INTO game_set_starts(user_id,request_id,fingerprint,room_id) VALUES ($1,$2,$3,$4)', [owner, body.requestId, fingerprint, room]);
        return json({ room, token }, 201);
      });
    }
    const selected = (await db.query<GameSet>('SELECT id, owner_id, title, description, songs, music_brief, categories, starting_points FROM game_sets WHERE id=$1 AND (owner_id IS NULL OR owner_id=$2)', [body.id, session.user.id])).rows[0];
    if (!selected) return json({ error: 'Игра не найдена' }, 404);
    if (body.action === 'copy') {
      const id = randomUUID();
      await db.query('INSERT INTO game_sets(id,owner_id,title,description,songs,music_brief,categories,starting_points) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [id, session.user.id, selected.title + ' — копия', selected.description, JSON.stringify(selected.songs), selected.music_brief, JSON.stringify(selected.categories), selected.starting_points]);
      return json({ id }, 201);
    }
    if (!selected.songs.length) return json({ error: 'Добавьте хотя бы одну песню' }, 400);
    const songs = z.array(song).min(1).parse(selected.songs);
    const room = randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
    const hostToken = randomBytes(32).toString('base64url');
    const game = createGame(room, songs.map(s => ({ ...s, id: randomUUID() })), session.user.id, body.startingPoints);
    await db.query('INSERT INTO rooms(id,host_token,state) VALUES ($1,$2,$3)', [room, hostToken, JSON.stringify(game)]);
    return json({ room, token: hostToken }, 201);
  } catch (err) {
    return json({ error: err instanceof z.ZodError ? 'Проверьте название, песни и YouTube ID' : 'Не удалось выполнить действие' }, 400);
  }
}
