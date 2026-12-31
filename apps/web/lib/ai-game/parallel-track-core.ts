import type { DatabaseClient } from '../db';
import { generateHintBatch } from '../hint-pipeline';
import { generatedSongPoints } from './difficulty';
import { songKey, songSelectionSchema } from './song-selection';
import { videoIdSchema, wizardTrackSchema, wizardConfigSchema, type WizardDraft, type WizardTrack } from './wizard-model';
import { writeDraft, WizardConflict } from './wizard-store';
import { requireTrackLease, sameTrack, type TrackLease } from './track-admission';
import type { WizardProviders } from './wizard-step-core';

type Result={draft:WizardDraft;warning:string};
type Tx=Pick<DatabaseClient,'query'>;
export async function runParallelTrackCore(db:DatabaseClient,lease:TrackLease,expected:WizardTrack,kind:'replaceTrack'|'refreshHint',key:string,youtubeKey:string|undefined,signal:AbortSignal,providers:WizardProviders,settle?:(tx:Tx,result:Result)=>Promise<void>):Promise<Result>{
  // Count this request once under the short owner lock. No network I/O in transactions.
  const charged=await db.transaction(async tx=>{
    const draft=await requireTrackLease(tx,lease);
    const old=draft.state.tracks.find(t=>t.id===lease.trackId);
    if(!old||!sameTrack(old,expected))throw new WizardConflict('Песня изменилась.');
    return writeDraft(tx,lease.owner,draft.id,draft.revision,{...draft.state,trackCalls:draft.state.trackCalls+1});
  });
  const category=charged.state.categories.find(c=>c.id===expected.categoryId);
  if(!category)throw new WizardConflict('Категория не найдена.',404);
  let replacement:WizardTrack|undefined;
  let warning='';
  try{
    if(kind==='replaceTrack'){
      if(!youtubeKey)throw new WizardConflict('Не настроен YOUTUBE_API_KEY.',503);
      const input=songSelectionSchema.parse({prompt:charged.state.musicBrief,category:category.title,categoryBrief:category.musicBrief,count:1,workflowId:charged.id,
        existingSongs:charged.state.tracks.map(t=>({title:t.title,artist:t.artist,...(t.youtubeId?{youtubeId:t.youtubeId}:{})}))});
      const result=await providers.generateSongs(input,key,youtubeKey,signal);
      const candidate=result.songs.find(s=>videoIdSchema.safeParse(s.youtubeId).success&&!charged.state.tracks.some(t=>songKey(t)===songKey(s)||t.youtubeId===s.youtubeId));
      if(candidate)replacement=wizardTrackSchema.parse({...expected,title:candidate.title,artist:candidate.artist,youtubeId:candidate.youtubeId,verification:'verified',startSeconds:0,hints:[],introHint:'',hintSourceUrl:undefined,hintAttempts:0});
      else warning='Не нашли подходящую замену. Исходная песня сохранена.';
    } else {
      const results=await generateHintBatch([{title:expected.title,artist:expected.artist,category:category.title}],0,AbortSignal.any([signal,AbortSignal.timeout(240000)]),providers.createHintReviewer(key,charged.state.humorStyle,charged.state.humorBrief));
      const hints=results[0]?.hints;
      if(hints?.length===1)replacement={...expected,hints,introHint:hints[0],hintSourceUrl:results[0]?.sourceUrl,hintAttempts:0};
      else warning='Не удалось получить новую подсказку. Исходная подсказка сохранена.';
    }
  }catch(error){if(error instanceof WizardConflict)throw error;warning='AI не завершил поиск. Исходные данные сохранены.';}
  // Commit against the latest snapshot; another track can have completed first.
  return db.transaction(async tx=>{
    let latest=await requireTrackLease(tx,lease);
    if(JSON.stringify(wizardConfigSchema.parse(latest.state).categories.map(c=>({...c,targetCount:0})))!==JSON.stringify(wizardConfigSchema.parse(charged.state).categories.map(c=>({...c,targetCount:0})))||latest.state.musicBrief!==charged.state.musicBrief||latest.state.humorStyle!==charged.state.humorStyle||latest.state.humorBrief!==charged.state.humorBrief)throw new WizardConflict('Настройки игры изменились. Исходная песня сохранена.');
    const target=latest.state.tracks.find(t=>t.id===lease.trackId);
    if(!target||!sameTrack(target,expected))throw new WizardConflict('Песня изменилась. Исходные данные сохранены.');
    if(replacement&&kind==='replaceTrack'&&latest.state.tracks.some(t=>t.id!==target.id&&(songKey(t)===songKey(replacement!)||t.youtubeId===replacement!.youtubeId))){
      replacement=undefined;warning='Такая песня уже появилась в игре. Исходная песня сохранена.';
    }
    if(replacement)latest=await writeDraft(tx,lease.owner,latest.id,latest.revision,{...latest.state,tracks:latest.state.tracks.map(t=>t.id===target.id?replacement!:t),review:null});
    const result={draft:latest,warning};
    await settle?.(tx,result);
    return result;
  });
}

/** A single explicit addition. A full category grows by one only after a unique candidate is saved. */
export async function addParallelTrackCore(db:DatabaseClient,lease:TrackLease,categoryId:string,key:string,youtubeKey:string,signal:AbortSignal,providers:WizardProviders,settle?:(tx:Tx,result:Result)=>Promise<void>):Promise<Result>{
  const charged=await db.transaction(async tx=>{
    const draft=await requireTrackLease(tx,lease);
    if(!draft.state.categories.some(c=>c.id===categoryId))throw new WizardConflict('Категория не найдена.',404);
    return writeDraft(tx,lease.owner,draft.id,draft.revision,{...draft.state,trackCalls:draft.state.trackCalls+1});
  });
  const category=charged.state.categories.find(c=>c.id===categoryId)!;
  let candidate:WizardTrack|undefined;
  try {
    const input=songSelectionSchema.parse({prompt:charged.state.musicBrief,category:category.title,categoryBrief:category.musicBrief,count:1,workflowId:charged.id,
      existingSongs:charged.state.tracks.map(t=>({title:t.title,artist:t.artist,...(t.youtubeId?{youtubeId:t.youtubeId}:{})}))});
    const result=await providers.generateSongs(input,key,youtubeKey,signal);
    const song=result.songs.find(s=>videoIdSchema.safeParse(s.youtubeId).success&&!charged.state.tracks.some(t=>songKey(t)===songKey(s)||t.youtubeId===s.youtubeId));
    if(song)candidate=wizardTrackSchema.parse({id:crypto.randomUUID(),categoryId,title:song.title,artist:song.artist,youtubeId:song.youtubeId,points:generatedSongPoints(song.points,category.points),startSeconds:0,hints:[],introHint:'',verification:'verified',hintAttempts:0});
  }catch(error){if(error instanceof WizardConflict)throw error;}
  return db.transaction(async tx=>{
    let latest=await requireTrackLease(tx,lease);
    const c=latest.state.categories.find(c=>c.id===categoryId);
    if(!c||!latest.state.confirmed||c.musicBrief!==category.musicBrief||latest.state.musicBrief!==charged.state.musicBrief)throw new WizardConflict('Настройки игры изменились.');
    const filled=latest.state.tracks.filter(t=>t.categoryId===categoryId).length;
    const total=latest.state.categories.reduce((n,x)=>n+x.targetCount,0);
    const grow=filled>=c.targetCount;
    let warning='';
    if(!candidate)warning='Не нашли подходящую песню. Можно повторить поиск.';
    else if(latest.state.tracks.some(t=>songKey(t)===songKey(candidate!)||t.youtubeId===candidate!.youtubeId))warning='Такая песня уже появилась в игре.';
    else if(latest.state.tracks.length>=100||(grow&&(c.targetCount>=30||total>=100)))warning='В категории или игре достигнут максимум песен.';
    else latest=await writeDraft(tx,lease.owner,latest.id,latest.revision,{...latest.state,categories:grow?latest.state.categories.map(x=>x.id===categoryId?{...x,targetCount:x.targetCount+1}:x):latest.state.categories,tracks:[...latest.state.tracks,candidate],review:null});
    const result={draft:latest,warning};await settle?.(tx,result);return result;
  });
}
