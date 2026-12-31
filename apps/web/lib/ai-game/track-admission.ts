import type { DatabaseClient } from '../db';
import { WizardConflict, lockWizardOwner, readDraft } from './wizard-store';
import { activeTrackCount, activeGlobalCount } from './track-lease-queries';
import { MAX_PARALLEL_TRACKS, canSuggestCategories, wizardTrackSchema, type WizardDraft, type WizardTrack } from './wizard-model';
import { reserveQuotaSql, AI_HOURLY_REQUEST_LIMIT } from './admission-queries';

type Tx=Pick<DatabaseClient,'query'>;
export type TrackLease={owner:string;draftId:string;trackId:string;token:string};
export const sameTrack=(a:WizardTrack,b:WizardTrack)=>JSON.stringify(wizardTrackSchema.parse(a))===JSON.stringify(wizardTrackSchema.parse(b));

export { activeTrackCount, activeGlobalCount } from './track-lease-queries';
export { assertNoTrackWork } from './wizard-store';
export async function acquireTrackLease(tx:Tx,owner:string,draftId:string,trackId:string,token:string,expected:WizardTrack|null,revision:number,categoryId?:string):Promise<TrackLease>{
  await lockWizardOwner(tx,owner);
  const draft=await readDraft(tx,owner);
  if(!draft||draft.id!==draftId)throw new WizardConflict('Черновик не найден.',404);
  if(!canSuggestCategories(draft.state))throw new WizardConflict('Опиши музыку для всей игры.',400);
  if(revision>draft.revision)throw new WizardConflict('Черновик изменился. Обнови страницу.');
  if(expected){
    const track=draft.state.tracks.find(t=>t.id===trackId);
    if(!track||!sameTrack(track,expected))throw new WizardConflict('Песня изменилась. Обнови черновик.');
  }else if(!draft.state.confirmed||!draft.state.categories.some(c=>c.id===categoryId)||draft.state.tracks.length>=100){
    throw new WizardConflict('Подтверди структуру и проверь свободные места в игре.',400);
  }
  if(!expected&&categoryId){
    const category=draft.state.categories.find(c=>c.id===categoryId)!;
    const filled=draft.state.tracks.filter(t=>t.categoryId===categoryId).length;
    const total=draft.state.categories.reduce((n,c)=>n+c.targetCount,0);
    if(filled>=category.targetCount&&(category.targetCount>=30||total>=100))throw new WizardConflict('В категории или игре достигнут максимум песен.',400);
  }
  const exclusive=await tx.query('SELECT user_id FROM ai_work_leases WHERE user_id=$1 AND expires_at>now()',[owner]);
  if(exclusive.rows.length)throw new WizardConflict('Дождись завершения общей AI-генерации.');
  await tx.query('SELECT id FROM ai_generation_gate WHERE id=1 FOR UPDATE');
  if(await activeGlobalCount(tx)>=5)throw new WizardConflict('Сейчас выполняется много AI-запросов. Попробуй немного позже.',429);
  if(await activeTrackCount(tx,owner)>=MAX_PARALLEL_TRACKS)throw new WizardConflict('Одновременно можно искать до трёх песен.',429);
  const lease=await tx.query(`INSERT INTO ai_track_leases(owner_id,draft_id,track_id,token,expires_at) VALUES($1,$2,$3,$4,now()+interval '6 minutes')
    ON CONFLICT(owner_id,track_id) DO UPDATE SET draft_id=EXCLUDED.draft_id, token=EXCLUDED.token, expires_at=EXCLUDED.expires_at
    WHERE ai_track_leases.expires_at<=now() RETURNING token`,[owner,draftId,trackId,token]);
  if(!lease.rows.length)throw new WizardConflict('Поиск этой песни уже идёт.');
  if(!(await tx.query(reserveQuotaSql,[owner])).rows.length)throw new WizardConflict(`Лимит: ${AI_HOURLY_REQUEST_LIMIT} AI-запросов в час. Попробуйте позже.`,429);
  return {owner,draftId,trackId,token};
}
export async function releaseTrackLease(tx:Tx,lease:TrackLease){
  await tx.query('DELETE FROM ai_track_leases WHERE owner_id=$1 AND draft_id=$2 AND track_id=$3 AND token=$4',[lease.owner,lease.draftId,lease.trackId,lease.token]);
}
export async function requireTrackLease(tx:Tx,lease:TrackLease):Promise<WizardDraft>{
  await lockWizardOwner(tx,lease.owner);
  const active=await tx.query('SELECT token FROM ai_track_leases WHERE owner_id=$1 AND draft_id=$2 AND track_id=$3 AND token=$4 AND expires_at>now()',[lease.owner,lease.draftId,lease.trackId,lease.token]);
  const draft=await readDraft(tx,lease.owner);
  if(!active.rows.length||!draft||draft.id!==lease.draftId)throw new WizardConflict('Поиск уже неактуален. Исходная песня сохранена.');
  return draft;
}
