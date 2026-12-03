import type { DatabaseClient } from '../db';
import type { generateSongs } from './song-generator';
import type { createHintReviewer } from './hint-generator';
import { generateHintBatch, runHintBatches } from '../hint-pipeline';
import { generatedSongPoints } from './difficulty';
import { songKey, songSelectionSchema } from './song-selection';
import { nextWizardStep, videoIdSchema, wizardTrackSchema, type WizardDraft, type WizardState } from './wizard-model';
import { writeDraft, requireDraft, WizardConflict } from './wizard-store';

export type WizardProviders = { generateSongs:typeof generateSongs; createHintReviewer:typeof createHintReviewer };
export async function runWizardStepCore(db:DatabaseClient,owner:string,draft:WizardDraft,key:string,youtubeKey:string|undefined,signal:AbortSignal,providers:WizardProviders) {
  const step=nextWizardStep(draft.state);
  if(!step) throw new WizardConflict('Нет доступных шагов. Проверь недостающие песни и подсказки.');
  if(step.kind==='songs'&&!youtubeKey) throw new WizardConflict('Не настроен YOUTUBE_API_KEY.',503);
  let current=await writeDraft(db,owner,draft.id,draft.revision,{
    ...draft.state,calls:draft.state.calls+1,review:null,
    searchAttempts:step.kind==='songs'?{...draft.state.searchAttempts,[step.categoryId]:(draft.state.searchAttempts[step.categoryId]??0)+1}:draft.state.searchAttempts,
    tracks:step.kind==='hints'?draft.state.tracks.map(t=>step.trackIds.includes(t.id)?{...t,hintAttempts:t.hintAttempts+1}:t):draft.state.tracks,
  });
  const save=async(state:WizardState)=>{current=await writeDraft(db,owner,current.id,current.revision,state);};
  if(step.kind==='songs'){
    const c=current.state.categories.find(c=>c.id===step.categoryId)!;
    try {
      const selection=songSelectionSchema.parse({
        prompt:current.state.musicBrief,category:c.title,categoryBrief:c.musicBrief,count:step.count,workflowId:draft.id,
        existingSongs:current.state.tracks.map(t=>({title:t.title,artist:t.artist,...(t.youtubeId?{youtubeId:t.youtubeId}:{})})),
      });
      const result=await providers.generateSongs(selection,key,youtubeKey!,signal);
      const seen=new Set(current.state.tracks.map(songKey));
      const ids=new Set(current.state.tracks.map(t=>t.youtubeId).filter(Boolean));
      const additions=[];
      for(const s of result.songs){
        if(additions.length>=step.count||seen.has(songKey(s)))continue;
        const id=videoIdSchema.safeParse(s.youtubeId).success&&!ids.has(s.youtubeId)?s.youtubeId:'';
        const parsed=wizardTrackSchema.safeParse({id:crypto.randomUUID(),categoryId:c.id,title:s.title,artist:s.artist,youtubeId:id,points:generatedSongPoints(s.points,c.points),startSeconds:0,hints:[],introHint:'',verification:id?'verified':'missing',hintAttempts:0});
        if(!parsed.success)continue;
        seen.add(songKey(s));if(id)ids.add(id);additions.push(parsed.data);
      }
      if(additions.length)await save({...current.state,tracks:[...current.state.tracks,...additions]});
      else current=await requireDraft(db,owner,current.id,current.revision);
      return {draft:current,warning:additions.length===step.count?'':c.title+': найдено '+additions.length+' из '+step.count+' песен. Можно продолжить или заполнить вручную.'};
    } catch(error) {
      if(error instanceof WizardConflict)throw error;
      current=await requireDraft(db,owner,current.id,current.revision);
      return {draft:current,warning:c.title+': подбор не завершился. Попытка учтена, готовые песни сохранены.'};
    }
  }
  // Serialize checkpoint writes even though the shared hint workers run concurrently.
  const selected=step.trackIds.map(id=>current.state.tracks.find(t=>t.id===id)!);
  const abort=new AbortController();
  const combined=AbortSignal.any([signal,abort.signal,AbortSignal.timeout(240000)]);
  let queue=Promise.resolve();
  let checkpointError:unknown;
  try {
    await runHintBatches(selected.map(t=>({title:t.title,artist:t.artist,category:current.state.categories.find(c=>c.id===t.categoryId)!.title})),combined,
      providers.createHintReviewer(key,current.state.humorStyle,current.state.humorBrief),results=>{
        queue=queue.then(async()=>{
          if(checkpointError)return;
          const byId=new Map(results.flatMap(r=>r.hints.length===1&&selected[r.index] ? [[selected[r.index].id,r] as const]:[]));
          if(!byId.size)return;
          await save({...current.state,tracks:current.state.tracks.map(t=>{
            const result=byId.get(t.id);
            return result?{...t,hints:result.hints,introHint:result.hints[0],hintSourceUrl:result.sourceUrl}:t;
          })});
        }).catch(error=>{checkpointError=error;abort.abort();});
      },error=>console.error('Wizard hint batch failed:',error instanceof Error?error.name:'UnknownError'));
    await queue;
    if(checkpointError)throw checkpointError;
    current=await requireDraft(db,owner,current.id,current.revision);
    const missing=current.state.tracks.filter(t=>step.trackIds.includes(t.id)&&!t.introHint).length;
    return {draft:current,warning:missing?'Подсказки не готовы для '+missing+' песен. Готовые подсказки сохранены.':''};
  } finally {abort.abort();await queue;}
}


// Keep a working song/hint intact if an AI replacement cannot be verified.
export async function refreshWizardTrackCore(db:DatabaseClient,owner:string,draft:WizardDraft,trackId:string,kind:'replaceTrack'|'refreshHint',key:string,youtubeKey:string|undefined,signal:AbortSignal,providers:WizardProviders){
  const old=draft.state.tracks.find(t=>t.id===trackId);
  const category=draft.state.categories.find(c=>c.id===old?.categoryId);
  if(!old||!category)throw new WizardConflict('Песня не найдена.',404);
  if(kind==='replaceTrack'&&!youtubeKey)throw new WizardConflict('Не настроен YOUTUBE_API_KEY.',503);
  const charged=await writeDraft(db,owner,draft.id,draft.revision,{...draft.state,calls:draft.state.calls+1});
  let replacement=old;
  try{
    if(kind==='replaceTrack'){
      const input=songSelectionSchema.parse({prompt:charged.state.musicBrief,category:category.title,categoryBrief:category.musicBrief,count:1,workflowId:draft.id,
        existingSongs:charged.state.tracks.map(t=>({title:t.title,artist:t.artist,...(t.youtubeId?{youtubeId:t.youtubeId}:{})}))});
      const result=await providers.generateSongs(input,key,youtubeKey!,signal);
      const candidate=result.songs.find(s=>videoIdSchema.safeParse(s.youtubeId).success&&!charged.state.tracks.some(t=>songKey(t)===songKey(s)||t.youtubeId===s.youtubeId));
      if(!candidate)return {draft:await requireDraft(db,owner,charged.id,charged.revision),warning:'Не найдено подходящей замены. Исходная песня сохранена.'};
      replacement=wizardTrackSchema.parse({...old,title:candidate.title,artist:candidate.artist,youtubeId:candidate.youtubeId,verification:'verified',startSeconds:0,hints:[],introHint:'',hintSourceUrl:undefined,hintAttempts:0});
    }else{
      const results=await generateHintBatch([{title:old.title,artist:old.artist,category:category.title}],0,AbortSignal.any([signal,AbortSignal.timeout(240000)]),providers.createHintReviewer(key,charged.state.humorStyle,charged.state.humorBrief));
      const hints=results[0]?.hints;
      if(hints?.length!==1)return {draft:await requireDraft(db,owner,charged.id,charged.revision),warning:'Не удалось получить новую подсказку. Исходная подсказка сохранена.'};
      replacement={...old,hints,introHint:hints[0],hintSourceUrl:results[0]?.sourceUrl,hintAttempts:0};
    }
  }catch(error){
    if(error instanceof WizardConflict)throw error;
    return {draft:await requireDraft(db,owner,charged.id,charged.revision),warning:'AI не завершил замену. Исходные данные сохранены.'};
  }
  return {draft:await writeDraft(db,owner,draft.id,charged.revision,{...charged.state,tracks:charged.state.tracks.map(t=>t.id===old.id?replacement:t),review:null}),warning:''};
}
