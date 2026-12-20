import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DatabaseClient } from '../db';
import { createGame } from '../game';
import { draftSongInput, organizerSongInput, songInput } from '../song-input';
import { gameMetadataSchema } from './game-metadata';

const fields = gameMetadataSchema.extend({
  id: z.string().optional(), title: z.string().trim().min(1).max(100),
  description: z.string().max(500), songs: z.array(organizerSongInput).max(100),
});
export const saveGameActionSchema = fields.extend({ action: z.literal('save'), songs: z.array(draftSongInput).max(100) });
export const saveAndStartActionSchema = fields.extend({
  action: z.literal('saveAndStart'), requestId: z.string().uuid(),
  startingPoints: z.number().int().min(1).max(100000).default(300),
});
type SaveAction = z.infer<typeof saveGameActionSchema> | z.infer<typeof saveAndStartActionSchema>;

export async function saveGameSnapshot(db: DatabaseClient, owner: string, body: SaveAction) {
  return db.transaction(tx=>saveGameSnapshotInTransaction(tx,owner,body));
}

// The wizard publishes its snapshot and receipt in the same transaction.
export async function saveGameSnapshotInTransaction(tx: Pick<DatabaseClient,'query'>, owner: string, body: SaveAction, newId?:string) {
    if (body.action === 'saveAndStart' && !body.songs.length) return { status: 400, value: { error: 'Добавьте хотя бы одну песню' } };
    const fingerprint = body.action === 'saveAndStart'
      ? createHash('sha256').update(JSON.stringify(body)).digest('hex') : '';
    if (body.action === 'saveAndStart') {
      // Serialize launches for the same owner without holding a lock during AI calls.
      const user = await tx.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE', [owner]);
      if (!user.rows.length) return { status: 403, value: { error: 'Игру нельзя изменить' } };
      const previous = (await tx.query<{ fingerprint: string; room: string; token: string }>(
        'SELECT s.fingerprint, r.id AS room, r.host_token AS token FROM game_set_starts s JOIN rooms r ON r.id=s.room_id WHERE s.user_id=$1 AND s.request_id=$2',
        [owner, body.requestId],
      )).rows[0];
      if (previous) return previous.fingerprint === fingerprint
        ? { status: 200, value: { room: previous.room, token: previous.token } }
        : { status: 409, value: { error: 'Запрос запуска уже использован для другой версии игры' } };
    }
    const id = body.id || newId || randomUUID();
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
      if (!result.rows.length) return { status: 403, value: { error: 'Игру нельзя изменить' } };
    }
    if (body.action === 'save') return { status: body.id ? 200 : 201, value: { id } };
    const room = randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
    const token = randomBytes(32).toString('base64url');
    const game = createGame(room, body.songs.map(song => ({ ...songInput.parse(song), id: randomUUID() })), owner, body.startingPoints);
    await tx.query('INSERT INTO rooms(id,host_token,state) VALUES ($1,$2,$3)', [room, token, JSON.stringify(game)]);
    await tx.query('INSERT INTO game_set_starts(user_id,request_id,fingerprint,room_id) VALUES ($1,$2,$3,$4)', [owner, body.requestId, fingerprint, room]);
    return { status: 201, value: { room, token } };
}
