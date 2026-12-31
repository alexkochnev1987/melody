import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { database } from '@/lib/db';
import { applyCommand, createGame, publicGame, type Game, type Command } from '@/lib/game';
import { getAuth } from '@/lib/auth';
import { roomSnapshot } from '@/lib/game-realtime';
import { publishRoomChange } from '@/lib/room-pubsub';
import { songInput } from '@/lib/song-input';
import { getGuestIdentity } from '@/lib/guest-identity';
import { findGuestPlayer } from '@/lib/room-recovery';
import { issueRecoveryCode, findRecoveryPlayer } from '@/lib/recovery-code';

const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), songs: z.array(songInput).min(1).max(100), startingPoints: z.number().int().min(1).max(100000).default(300) }),
  z.object({ action: z.literal('join'), room: z.string().length(6), name: z.string().trim().min(1).max(40) }),
  z.object({ action: z.literal('recover'), room: z.string().regex(/^[A-Z0-9]{6}$/) }),
  z.object({ action: z.literal('issueRecovery'), room: z.string().regex(/^[A-Z0-9]{6}$/) }),
  z.object({ action: z.literal('redeemRecovery'), room: z.string().regex(/^[A-Z0-9]{6}$/),
    code: z.string().trim().min(12).max(40) }),
  z.object({ action: z.literal('command'), room: z.string().length(6), command: z.discriminatedUnion('type', [
    z.object({ type: z.literal('createTeam'), id: z.string().uuid(), teamId: z.string().uuid(), name: z.string().trim().min(1).max(40), color: z.string() }),
    z.object({ type: z.literal('deleteTeam'), id: z.string().uuid(), teamId: z.string().uuid() }),
    z.object({ type: z.literal('assignTeam'), id: z.string().uuid(), playerId: z.string(), teamId: z.string().uuid().nullable() }),
    z.object({ type: z.literal('start'), id: z.string().uuid() }),
    z.object({ type: z.literal('buzz'), id: z.string().uuid(), songId: z.string().uuid() }),
    z.object({ type: z.literal('judge'), id: z.string().uuid(), correct: z.boolean(), playerId: z.string().optional() }),
    z.object({ type: z.literal('resume'), id: z.string().uuid() }),
    z.object({ type: z.literal('adjust'), id: z.string().uuid(), playerId: z.string(), delta: z.number().int(), reason: z.string() }),
    z.object({ type: z.literal('choose'), id: z.string().uuid(), songId: z.string().uuid() }),
    z.object({ type: z.literal('playback'), id: z.string().uuid(), songId: z.string().uuid(), active: z.boolean(), controller: z.string().uuid().optional() }),
    z.object({ type: z.literal('bid'), id: z.string().uuid(), songId: z.string().uuid(),
      points: z.number().int().min(0).max(100000), seconds: z.number().int().min(2) }),
    z.object({ type: z.literal('closeBidding'), id: z.string().uuid() }),
    z.object({ type: z.literal('beginAuctionRound'), id: z.string().uuid(), songId: z.string().uuid(), bidCommandId: z.string().uuid().nullable() }),
    z.object({ type: z.literal('cancelBidding'), id: z.string().uuid(), songId: z.string().uuid() }),
    z.object({ type: z.literal('setSkipAuction'), id: z.string().uuid(), enabled: z.boolean() }),
    z.object({ type: z.literal('allowChoice'), id: z.string().uuid() }),
    z.object({ type: z.literal('expire'), id: z.string().uuid(), songId: z.string().uuid() }),
    z.object({ type: z.literal('hint'), id: z.string().uuid() }),
    z.object({ type: z.literal('skip'), id: z.string().uuid(), songId: z.string().uuid().optional(),
      expectedStatus: z.enum(['selected', 'playing', 'awaitingJudgment', 'openAnswer', 'secondBuzzed']).optional() }),
    z.object({ type: z.literal('next'), id: z.string().uuid() }),
  ]) }),
]);
type Row = { state: Game; host_token: string };
const reply = (data: unknown, status = 200, setCookie?: string) => Response.json(data, {
  status,
  headers: { 'Cache-Control': 'private, no-store', ...(setCookie ? { 'Set-Cookie': setCookie } : {}) },
});
const token = (req: Request) => req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
const secret = () => randomBytes(32).toString('base64url');

export async function GET(req: Request) {
  const room = new URL(req.url).searchParams.get('room')?.toUpperCase();
  if (!room || !/^[A-Z0-9]{6}$/.test(room)) return reply({ error: 'Неверный код комнаты' }, 400);
  const db = await database();
  const row = (await db.query<Row>('SELECT state, host_token FROM rooms WHERE id = $1', [room])).rows[0];
  if (!row) return reply({ error: 'Комната не найдена' }, 404);
  const snapshot = roomSnapshot(row.state);
  return reply(token(req) && token(req) === row.host_token
    ? { ...snapshot, hostSong: row.state.songs[row.state.songIndex] }
    : snapshot);
}

export async function POST(req: Request) {
  try {
    const body = requestSchema.parse(await req.json());
    const db = await database();
    if (body.action === 'create') {
      const session = await (await getAuth()).api.getSession({ headers: req.headers });
      if (!session) return reply({ error: 'Чтобы создать комнату, войдите через Google в разделе «Мои игры».' }, 401);
      const room = randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
      const hostToken = secret();
      const game = createGame(room, body.songs.map(s => ({ ...s, id: randomUUID() })), session.user.id, body.startingPoints);
      await db.query('INSERT INTO rooms (id, host_token, state) VALUES ($1,$2,$3)', [room, hostToken, JSON.stringify(game)]);
      return reply({ room, token: hostToken }, 201);
    }
    return await db.transaction(async tx => {
      const row = (await tx.query<Row>('SELECT state, host_token FROM rooms WHERE id = $1 FOR UPDATE', [body.room])).rows[0];
      if (!row) return reply({ error: 'Комната не найдена' }, 404);
      if (body.action === 'issueRecovery') {
        const participant = (await tx.query<{ player_id: string }>(
          'SELECT player_id FROM room_players WHERE room_id=$1 AND token=$2',
          [body.room, token(req)],
        )).rows[0];
        if (!participant || !row.state.players.some(p => p.id === participant.player_id)) {
          return reply({ error: 'Нет доступа к участнику' }, 403);
        }
        const { code, credential } = issueRecoveryCode(body.room);
        const state: Game = {
          ...row.state,
          recoveryCredentials: {
            ...row.state.recoveryCredentials,
            [participant.player_id]: credential,
          },
        };
        await tx.query('UPDATE rooms SET state=$2 WHERE id=$1', [body.room, JSON.stringify(state)]);
        return reply({ recoveryCode: code, expiresAt: credential.expiresAt });
      }
      if (body.action === 'redeemRecovery') {
        const playerId = findRecoveryPlayer(row.state, body.code);
        if (!playerId) return reply({ error: 'Код неверный или срок действия истёк' }, 403);
        const player = row.state.players.find(p => p.id === playerId);
        if (!player) return reply({ error: 'Участник не найден' }, 404);
        const guest = getGuestIdentity(req);
        const identityOwner = row.state.identityHashes?.[guest.hash];
        if (identityOwner && identityOwner !== playerId) {
          return reply({ error: 'Этот браузер уже связан с другим игроком этой комнаты' }, 409);
        }
        // Transfer control to this device. Previous bearer token and recovery
        // code immediately stop working, so a player cannot be impersonated
        // by retaining a screenshot of an already-redeemed code.
        const nextToken = secret();
        const { code, credential } = issueRecoveryCode(body.room);
        const previousHashes = Object.fromEntries(
          Object.entries(row.state.identityHashes ?? {}).filter(([, id]) => id !== playerId),
        );
        const state: Game = {
          ...row.state,
          identityHashes: { ...previousHashes, [guest.hash]: playerId },
          recoveryCredentials: { ...row.state.recoveryCredentials, [playerId]: credential },
        };
        const updated = await tx.query(
          'UPDATE room_players SET token=$3 WHERE room_id=$1 AND player_id=$2 RETURNING player_id',
          [body.room, playerId, nextToken],
        );
        if (!updated.rows.length) return reply({ error: 'Не удалось восстановить участника' }, 409);
        await tx.query('UPDATE rooms SET state=$2 WHERE id=$1', [body.room, JSON.stringify(state)]);
        return reply({
          room: body.room, playerId, token: nextToken, name: player.name, score: player.score,
          recoveryCode: code, restored: true,
        }, 200, guest.setCookie);
      }
      if (body.action === 'recover') {
        const identity = getGuestIdentity(req);
        const existingPlayer = findGuestPlayer(row.state, identity.hash);
        if (!existingPlayer) {
          return reply({ error: 'Сохранённое место в этой комнате не найдено' }, 404, identity.setCookie);
        }
        const existingId = existingPlayer.id;
        const existingToken = (await tx.query<{ token: string }>(
          'SELECT token FROM room_players WHERE room_id=$1 AND player_id=$2',
          [body.room, existingId],
        )).rows[0]?.token;
        if (!existingToken) {
          return reply({ error: 'Не удалось восстановить доступ к комнате' }, 409, identity.setCookie);
        }
        return reply({
          room: body.room, playerId: existingId, token: existingToken,
          name: existingPlayer.name, score: existingPlayer.score, restored: true,
        }, 200, identity.setCookie);
      }
      if (body.action === 'join') {
        const identity = getGuestIdentity(req);
        const existingPlayer = findGuestPlayer(row.state, identity.hash);
        if (existingPlayer) {
          const existingId = existingPlayer.id;
          // A returning guest can recover their original room participant
          // using their HttpOnly browser identity, without doubling their score.
          const existing = (await tx.query<{ token: string }>(
            'SELECT token FROM room_players WHERE room_id=$1 AND player_id=$2',
            [body.room, existingId],
          )).rows[0];
          if (!existing) return reply({ error: 'Не удалось восстановить участника' }, 409);
          return reply({ room: body.room, token: existing.token, playerId: existingId, restored: true },
            200, identity.setCookie);
        }
        const playerId = randomUUID(), playerToken = secret();
        const game = applyCommand(row.state, {
          type: 'join', id: randomUUID(), playerId, name: body.name, identityHash: identity.hash,
        });
        const { code, credential } = issueRecoveryCode(body.room);
        const persisted: Game = {
          ...game,
          recoveryCredentials: { ...game.recoveryCredentials, [playerId]: credential },
        };
        await tx.query('INSERT INTO room_players (room_id,token,player_id) VALUES ($1,$2,$3)', [body.room, playerToken, playerId]);
        await tx.query('UPDATE rooms SET state=$2 WHERE id=$1', [body.room, JSON.stringify(persisted)]);
        await publishRoomChange(tx, row.state, persisted);
        return reply({
          room: body.room, token: playerToken, playerId, recoveryCode: code,
        }, 200, identity.setCookie);
      }
      let command: Command;
      if (body.command.type === 'buzz' || body.command.type === 'choose' || body.command.type === 'bid') {
        const isHost = token(req) && token(req) === row.host_token;
        if (body.command.type === 'choose' && isHost) {
          command = body.command;
        } else {
          const player = (await tx.query<{ player_id: string }>(
            'SELECT player_id FROM room_players WHERE room_id=$1 AND token=$2',
            [body.room, token(req)],
          )).rows[0];
          if (!player) return reply({ error: 'Нет доступа игрока' }, 403);
          command = { ...body.command, playerId: player.player_id };
        }
      } else {
        if (!token(req) || token(req) !== row.host_token) return reply({ error: 'Нет доступа ведущего' }, 403);
        command = body.command;
      }
      const game = applyCommand(row.state, command);
      await tx.query('UPDATE rooms SET state=$2 WHERE id=$1', [body.room, JSON.stringify(game)]);
      await publishRoomChange(tx, row.state, game);
      return reply(publicGame(game));
    });
  } catch (error) {
    return reply({ error: error instanceof z.ZodError ? 'Проверьте данные' : error instanceof Error ? error.message : 'Ошибка сервера' }, 400);
  }
}
