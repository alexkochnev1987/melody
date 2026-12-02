import 'server-only';
import { randomUUID } from 'node:crypto';
import { database } from '@/lib/db';

export class AIAdmissionError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

// The lease expires only after the longest configured function duration, plus a margin.
// It is shared across instances; token-specific release cannot delete a newer lease.
export async function acquireAI(userId: string): Promise<() => Promise<void>> {
  const db = await database();
  const token = randomUUID();
  await db.transaction(async tx => {
    const lease = await tx.query<{ token: string }>(
      `INSERT INTO ai_work_leases(user_id,token,expires_at) VALUES ($1,$2,now()+interval '6 minutes')
       ON CONFLICT(user_id) DO UPDATE SET token=EXCLUDED.token,expires_at=EXCLUDED.expires_at
       WHERE ai_work_leases.expires_at<=now() RETURNING token`, [userId, token],
    );
    if (!lease.rows.length) throw new AIAdmissionError('Уже выполняется AI-запрос. Дождитесь завершения.', 409);
    const quota = await tx.query<{ requests: number }>(
      `INSERT INTO ai_usage(user_id,window_start,requests) VALUES ($1,date_trunc('hour',now()),1)
       ON CONFLICT(user_id,window_start) DO UPDATE SET requests=ai_usage.requests+1
       WHERE ai_usage.requests<10 RETURNING requests`, [userId],
    );
    if (!quota.rows.length) throw new AIAdmissionError('Лимит: 10 AI-запросов в час. Попробуйте позже.', 429);
  });
  return async () => {
    try { await db.query('DELETE FROM ai_work_leases WHERE user_id=$1 AND token=$2', [userId, token]); }
    catch (error) { console.error('AI lease release failed:', error instanceof Error ? error.name : 'UnknownError'); }
  };
}
