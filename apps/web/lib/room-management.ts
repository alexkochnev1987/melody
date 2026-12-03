import type { DatabaseClient } from './db';
import type { Game } from './game';

export type RoomAction = 'resume' | 'delete';

/** The account, not a room code or the guest identity, authorizes management. */
export async function manageRoom(
  db: DatabaseClient, ownerId: string, room: string, action: RoomAction,
  onDeleted?: (tx: Pick<DatabaseClient, 'query'>, state: Game) => Promise<void>,
) {
  return db.transaction(async tx => {
    const row = (await tx.query<{ state: Game; host_token: string }>(
      "SELECT state, host_token FROM rooms WHERE id=$1 AND state->>'ownerId'=$2 FOR UPDATE",
      [room, ownerId],
    )).rows[0];
    if (!row) return { status: 404, value: { error: 'Комната не найдена или нет доступа' } };
    if (action === 'resume') return { status: 200, value: { room, token: row.host_token } };
    // Existing room_players FK does not cascade. The other room references
    // already use ON DELETE CASCADE or SET NULL. Preserve reusable game sets.
    await tx.query('DELETE FROM room_players WHERE room_id=$1', [room]);
    await tx.query('DELETE FROM rooms WHERE id=$1', [room]);
    await onDeleted?.(tx, row.state);
    return { status: 200, value: { deleted: true } };
  });
}
