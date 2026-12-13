import type { DatabaseClient } from '../db';
import { saveGameActionSchema, saveAndStartActionSchema, saveGameSnapshotInTransaction } from './game-set-store';
import { generationProblems, wizardSaveProblems, MAX_WIZARD_CALLS } from './wizard-model';
import { lockWizardOwner, requireDraft, WizardConflict } from './wizard-store';
import { finishWorkflowSql, deleteClosedWorkflowSql } from './admission-queries';

export type Publication = { setId:string; room?:string; token?:string };

export async function publishWizard(db:DatabaseClient,owner:string,id:string,revision:number,launch:boolean):Promise<Publication> {
  return db.transaction(async tx=>{
    await lockWizardOwner(tx,owner);
    const previous=(await tx.query<{revision:number;launch:boolean;set_id:string;room_id:string|null;token:string|null}>(
      'SELECT p.revision,p.launch,p.set_id,p.room_id,r.host_token AS token FROM ai_game_publications p LEFT JOIN rooms r ON r.id=p.room_id WHERE p.owner_id=$1 AND p.draft_id=$2',[owner,id],
    )).rows[0];
    if(previous){
      if(previous.revision!==revision||previous.launch!==launch)throw new WizardConflict('Черновик уже опубликован с другими настройками.');
      return {setId:previous.set_id,...(previous.room_id&&previous.token?{room:previous.room_id,token:previous.token}:{})};
    }
    const draft=await requireDraft(tx,owner,id,revision);
    const state=draft.state;
    const problems=launch?generationProblems(state):wizardSaveProblems(state);
    if(problems.length)throw new WizardConflict(problems.join(' '),400);
    if(launch&&!state.review&&state.calls<MAX_WIZARD_CALLS)throw new WizardConflict('Сначала выполни AI-проверку качества.',400);
    const tracks=state.categories.flatMap(c=>state.tracks.filter(t=>t.categoryId===c.id).map(t=>({...t,category:c.title})));
    const fields={title:state.title,description:state.musicBrief,music_brief:state.musicBrief,categories:state.categories,starting_points:state.startingPoints,songs:tracks};
    const body=launch?saveAndStartActionSchema.parse({...fields,action:'saveAndStart',startingPoints:state.startingPoints,requestId:id}):saveGameActionSchema.parse({...fields,action:'save'});
    // Deleting conditionally first acquires the draft row lock. Any exception
    // rolls the entire transaction back, including this deletion.
    const deleted=await tx.query('DELETE FROM ai_game_drafts WHERE owner_id=$1 AND id=$2 AND revision=$3 RETURNING id',[owner,id,revision]);
    if(!deleted.rows.length)throw new WizardConflict('Черновик изменился. Обнови страницу.');
    const saved=await saveGameSnapshotInTransaction(tx,owner,body,id);
    if(saved.status>=400)throw new WizardConflict('Не удалось сохранить игру.',saved.status);
    const room='room' in saved.value?saved.value.room:undefined;
    const token='token' in saved.value?saved.value.token:undefined;
    if(launch&&(!room||!token))throw new Error('Missing room receipt');
    await tx.query('INSERT INTO ai_game_publications(draft_id,owner_id,revision,launch,set_id,room_id) VALUES ($1,$2,$3,$4,$5,$6)',[id,owner,revision,launch,id,room??null]);
    await tx.query(finishWorkflowSql,[owner,id]);
    await tx.query(deleteClosedWorkflowSql,[owner,id]);
    return {setId:id,...(room&&token?{room,token}:{})};
  });
}


export async function latestWizardPublication(db:Pick<DatabaseClient,'query'>,owner:string):Promise<Publication|null>{
  const row=(await db.query<{set_id:string;room_id:string|null;token:string|null}>(
    'SELECT p.set_id,p.room_id,r.host_token AS token FROM ai_game_publications p LEFT JOIN rooms r ON r.id=p.room_id WHERE p.owner_id=$1 ORDER BY p.created_at DESC LIMIT 1',[owner],
  )).rows[0];
  return row?{setId:row.set_id,...(row.room_id&&row.token?{room:row.room_id,token:row.token}:{})}:null;
}
