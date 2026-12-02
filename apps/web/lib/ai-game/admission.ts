import 'server-only';
import { randomUUID } from 'node:crypto';
import { database } from '@/lib/db';
import { reserveLeaseSql, reserveQuotaSql, releaseWorkflowStepSql, finishWorkflowSql, deleteClosedWorkflowSql, releaseStandaloneSql } from './admission-queries';

export class AIAdmissionError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

// A workflow holds the account across successive short requests. At most one
// request can run within it; a stale token cannot release a replacement lease.
export async function acquireAI(userId: string, workflowId?: string): Promise<() => Promise<void>> {
  const db = await database();
  const token = randomUUID();
  await db.transaction(async tx => {
    const lease = await tx.query<{ token: string }>(reserveLeaseSql, [userId, token, workflowId ?? null]);
    if (!lease.rows.length) throw new AIAdmissionError('Уже выполняется AI-генерация. Дождитесь завершения.', 409);
    const quota = await tx.query<{ requests: number }>(reserveQuotaSql, [userId]);
    if (!quota.rows.length) throw new AIAdmissionError('Лимит: 10 AI-запросов в час. Попробуйте позже.', 429);
  });
  return async () => {
    try {
      if (!workflowId) await db.query(releaseStandaloneSql, [userId, token]);
      else await db.transaction(async tx => {
        await tx.query(releaseWorkflowStepSql, [userId, token, workflowId]);
        await tx.query(deleteClosedWorkflowSql, [userId, workflowId]);
      });
    } catch (error) { console.error('AI lease release failed:', error instanceof Error ? error.name : 'UnknownError'); }
  };
}

export async function finishAIWorkflow(userId: string, workflowId: string): Promise<void> {
  const db = await database();
  await db.transaction(async tx => {
    await tx.query(finishWorkflowSql, [userId, workflowId]);
    await tx.query(deleteClosedWorkflowSql, [userId, workflowId]);
  });
}
