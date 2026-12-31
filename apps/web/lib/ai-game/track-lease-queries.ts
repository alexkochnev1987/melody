import type { DatabaseClient } from '../db';
type Tx=Pick<DatabaseClient,'query'>;
export async function activeTrackCount(tx:Tx,owner:string){
  return Number((await tx.query<{count:string}>('SELECT count(*)::text AS count FROM ai_track_leases WHERE owner_id=$1 AND expires_at>now()',[owner])).rows[0]?.count??0);
}
export async function activeGlobalCount(tx:Tx){
  return Number((await tx.query<{count:string}>(`SELECT ((SELECT count(*) FROM ai_work_leases WHERE token IS NOT NULL AND expires_at>now()) +
    (SELECT count(*) FROM ai_track_leases WHERE expires_at>now()))::text AS count`)).rows[0]?.count??0);
}
