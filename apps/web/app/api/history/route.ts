import { getAuth } from '@/lib/auth';
import { database } from '@/lib/db';
import type { Game } from '@/lib/game';
import { z } from 'zod';
import { manageRoom } from '@/lib/room-management';
import { competitors, contribution } from '@/lib/competitors';
import { publishRoomDeletion } from '@/lib/room-pubsub';

import { connection } from 'next/server';

type Row = { id: string; state: Game };

/**
 * Historic rooms already persist as PostgreSQL JSONB. Only games created by the
 * authenticated organizer are returned; host/player tokens never leave the DB.
 */
export async function GET(req: Request) {
  await connection();
  const session = await (await getAuth()).api.getSession({ headers: req.headers });
  if (!session) return Response.json({ error: 'Сначала войдите в аккаунт' }, { status: 401 });
  const db = await database();
  const rawOffset = Number(new URL(req.url).searchParams.get('offset') ?? '0');
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 && rawOffset <= 100000 ? rawOffset : 0;
  const rows = (await db.query<Row>(
    `SELECT id, state FROM rooms WHERE state->>'ownerId' = $1
       ORDER BY (state->>'startedAt') DESC NULLS LAST, id DESC LIMIT 51 OFFSET $2`,
    [session.user.id, offset],
  )).rows;
  const games = rows.slice(0,50).map(({ id, state }) => ({
    id,
    status: state.status,
    startedAt: state.startedAt ?? null,
    endedAt: state.endedAt ?? null,
    roundsPlayed: state.playedSongIds?.length ?? Math.max(0, state.songIndex + (state.status === 'finished' || state.status === 'revealed' ? 1 : 0)),
    totalRounds: state.songs.length,
    players: [...state.players].sort((a, b) => b.score - a.score).map(({ id, name, score }) => ({ id, name, score })),
    ...(state.teams?.length ? { competitors: competitors(state).sort((a,b)=>b.score-a.score).map(group=>({ id:group.id, name:group.name, score:group.score, team:!!group.team, members:group.members.map(player=>({id:player.id,name:player.name,contribution:contribution(state,player)})) })) } : {}),
    scoreEvents: state.scoreEvents,
    startingPoints: state.startingPoints ?? 0,
    bids: state.bidHistory ?? [],
  }));
  return Response.json({ games, nextOffset: rows.length > 50 ? offset + 50 : null }, { headers: { 'Cache-Control': 'no-store' } });
}

const actionSchema = z.object({
  action: z.enum(['resume', 'delete']),
  room: z.string().regex(/^[A-Z0-9]{6}$/),
});
const privateJson = (value: unknown, status: number) => Response.json(value, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});

export async function POST(req: Request) {
  const session = await (await getAuth()).api.getSession({ headers: req.headers });
  if (!session) return privateJson({ error: 'Сначала войдите в аккаунт' }, 401);
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return privateJson({ error: 'Неверный формат запроса' }, 415);
  }
  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return privateJson({ error: 'Проверьте данные комнаты' }, 400);
  try {
    const result = await manageRoom(await database(), session.user.id, parsed.data.room, parsed.data.action, publishRoomDeletion);
    return privateJson(result.value, result.status);
  } catch {
    return privateJson({ error: 'Не удалось выполнить действие с комнатой' }, 500);
  }
}
