import { connection } from 'next/server';
import { database } from '@/lib/db';
import type { Game } from '@/lib/game';
import { publicRoomSnapshot } from '@/lib/room-cache';
import { publicRoomHeaders } from '@/lib/room-cache-server';

const error = (message: string, status: number) =>
  Response.json({ error: message }, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Deliberately separate from the authenticated host endpoint. This route can
// never return hostSong, host_token, recovery credentials or identity hashes.
export async function GET(_request: Request, { params }: { params: Promise<{ room: string }> }) {
  await connection();
  const { room } = await params;
  if (!/^[A-Z0-9]{6}$/.test(room)) return error('Неверный код комнаты', 400);
  const db = await database();
  const row = (await db.query<{ state: Game }>('SELECT state FROM rooms WHERE id = $1', [room])).rows[0];
  if (!row) return error('Комната не найдена', 404);
  return Response.json(publicRoomSnapshot(row.state), { headers: publicRoomHeaders(room) });
}
