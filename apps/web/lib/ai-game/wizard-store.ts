import { randomUUID } from 'node:crypto';
import type { DatabaseClient } from '../db';
import { initialWizardState, wizardStateSchema, type WizardDraft, type WizardState } from './wizard-model';
import { activeTrackCount } from './track-lease-queries';
import { finishWorkflowSql, deleteClosedWorkflowSql } from './admission-queries';

type QueryClient = Pick<DatabaseClient, 'query'>;
export class WizardConflict extends Error {
  constructor(message: string, public readonly status = 409) { super(message); }
}
export async function assertNoTrackWork(tx:QueryClient,owner:string){
  if(await activeTrackCount(tx,owner))throw new WizardConflict('Дождись завершения поиска песен.');
}
export async function lockWizardOwner(tx: QueryClient, owner: string) {
  if (!(await tx.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE', [owner])).rows.length) {
    throw new WizardConflict('Аккаунт не найден.', 403);
  }
}
export async function readDraft(db: QueryClient, owner: string): Promise<WizardDraft | null> {
  const result = await db.query<WizardDraft>('SELECT id,revision,state FROM ai_game_drafts WHERE owner_id=$1', [owner]);
  const row=result.rows[0];
  return row?{...row,state:wizardStateSchema.parse(row.state)}:null;
}
export async function createDraft(db: DatabaseClient, owner: string): Promise<WizardDraft> {
  return db.transaction(async tx => {
    await lockWizardOwner(tx, owner);
    const existing = await readDraft(tx, owner);
    if (existing) return existing;
    await assertNoTrackWork(tx,owner);
    const lease = await tx.query('SELECT user_id FROM ai_work_leases WHERE user_id=$1 AND expires_at>now()', [owner]);
    if (lease.rows.length) throw new WizardConflict('Дождись завершения текущей AI-генерации.');
    const result = await tx.query<WizardDraft>(
      'INSERT INTO ai_game_drafts(id,owner_id,state) VALUES ($1,$2,$3) RETURNING id,revision,state',
      [randomUUID(), owner, JSON.stringify(initialWizardState)],
    );
    return result.rows[0];
  });
}
export async function requireDraft(db: QueryClient, owner: string, id: string, revision: number): Promise<WizardDraft> {
  const draft = await readDraft(db, owner);
  if (!draft || draft.id !== id) throw new WizardConflict('Черновик не найден.', 404);
  if (draft.revision !== revision) throw new WizardConflict('Черновик изменился. Обнови страницу.');
  return draft;
}
export async function writeDraft(db: QueryClient, owner: string, id: string, revision: number, state: WizardState): Promise<WizardDraft> {
  const result = await db.query<WizardDraft>(
    'UPDATE ai_game_drafts SET state=$4,revision=revision+1,updated_at=now() WHERE owner_id=$1 AND id=$2 AND revision=$3 RETURNING id,revision,state',
    [owner,id,revision,JSON.stringify(wizardStateSchema.parse(state))],
  );
  if (!result.rows.length) throw new WizardConflict('Черновик изменён или удалён. Результат не сохранён.');
  return result.rows[0];
}
export async function deleteDraft(db: DatabaseClient, owner: string, id: string, revision: number): Promise<void> {
  await db.transaction(async tx => {
    await lockWizardOwner(tx, owner);
    await assertNoTrackWork(tx,owner);
    const deleted = await tx.query(
      'DELETE FROM ai_game_drafts WHERE owner_id=$1 AND id=$2 AND revision=$3 RETURNING id',
      [owner,id,revision],
    );
    if (!deleted.rows.length) throw new WizardConflict('Черновик изменён или уже удалён. Обнови страницу.');
    // An in-flight provider call may still finish. Keep its lease until its
    // token-specific release, and never permit its old revision to write.
    await tx.query(finishWorkflowSql,[owner,id]);
    await tx.query(deleteClosedWorkflowSql,[owner,id]);
  });
}
