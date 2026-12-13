import 'server-only';
import { randomUUID } from 'node:crypto';
import { database } from '@/lib/db';
import { wizardEnabled } from './wizard-feature';
import { lockWizardOwner, readDraft } from './wizard-store';
import { AI_HOURLY_REQUEST_LIMIT, reserveLeaseSql, reserveQuotaSql, releaseWorkflowStepSql, finishWorkflowSql, deleteClosedWorkflowSql, releaseStandaloneSql, releaseWizardStepSql } from './admission-queries';
import { liveBillingMode } from '../billing/live-config';
import { reserveProviderBudget } from './provider-budget';

export class AIAdmissionError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

// A workflow holds the account across successive short requests. At most one
// request can run within it; a stale token cannot release a replacement lease.
export async function acquireAI(userId: string, workflowId?: string, options: { wizard?: boolean } = {}): Promise<() => Promise<void>> {
  const db = await database();
  const token = randomUUID();
  await db.transaction(async tx => {
    if(liveBillingMode()==='ready'){
      const monthlyCents=Number(process.env.AI_MONTHLY_BUDGET_CENTS??'1000');
      const dailyLimit=Number(process.env.AI_GLOBAL_DAILY_LIMIT??'20');
      let blocked;
      try{blocked=await reserveProviderBudget(tx,monthlyCents,dailyLimit);}
      catch{throw new AIAdmissionError('Лимит расходов AI настроен неверно.',503);}
      if(blocked==='monthly')throw new AIAdmissionError('Лимит расходов на AI в этом месяце достигнут.',503);
      if(blocked==='daily')throw new AIAdmissionError('Дневной лимит AI-запросов достигнут. Попробуйте завтра.',429);
    }
    if (wizardEnabled() || options.wizard) {
      await lockWizardOwner(tx, userId);
      const draft = await readDraft(tx, userId);
      if (options.wizard ? (!draft || draft.id !== workflowId) : Boolean(draft)) {
        throw new AIAdmissionError(options.wizard ? 'Черновик не найден.' : 'Сначала заверши или удали AI-черновик игры.', 409);
      }
      // A tiny admission-only lock; never hold it while calling an AI provider.
      await tx.query('SELECT id FROM ai_generation_gate WHERE id=1 FOR UPDATE');
      const active=await tx.query<{count:string}>('SELECT count(*)::text AS count FROM ai_work_leases WHERE token IS NOT NULL AND expires_at>now()');
      if(Number(active.rows[0]?.count??0)>=5)throw new AIAdmissionError('Сейчас выполняется много AI-запросов. Попробуй немного позже.',429);
    }
    const lease = await tx.query<{ token: string }>(reserveLeaseSql, [userId, token, workflowId ?? null]);
    if (!lease.rows.length) throw new AIAdmissionError('Уже выполняется AI-генерация. Дождитесь завершения.', 409);
    const quota = await tx.query<{ requests: number }>(reserveQuotaSql, [userId]);
    if (!quota.rows.length) throw new AIAdmissionError(`Лимит: ${AI_HOURLY_REQUEST_LIMIT} AI-запросов в час. Попробуйте позже.`, 429);
  });
  return async () => {
    try {
      if (options.wizard && workflowId) await db.query(releaseWizardStepSql, [userId, token, workflowId]);
      else if (!workflowId) await db.query(releaseStandaloneSql, [userId, token]);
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
