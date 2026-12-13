import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import type { DatabaseClient } from './db.ts';
import { schemaSql } from './schema.ts';
import { normalizeSuggestions, type WizardTrack } from './ai-game/wizard-model.ts';
import { createDraft, writeDraft, readDraft, deleteDraft, WizardConflict } from './ai-game/wizard-store.ts';
import { runWizardStepCore, refreshWizardTrackCore, type WizardProviders } from './ai-game/wizard-step-core.ts';
import { publishWizard, latestWizardPublication } from './ai-game/wizard-publication.ts';
import { saveGameActionSchema, saveAndStartActionSchema } from './ai-game/game-set-store.ts';
import { reserveLeaseSql, releaseWizardStepSql } from './ai-game/admission-queries.ts';

function adapter(pg:PGlite):DatabaseClient{
  return {query:async <T>(sql:string,params?:unknown[])=>({rows:(await pg.query(sql,params)).rows as T[]}),
    transaction:operation=>pg.transaction(tx=>operation({query:async <T>(sql:string,params?:unknown[])=>({rows:(await tx.query(sql,params)).rows as T[]})}))};
}
const sourceUrl = 'https://www.theguardian.com/music/2024/01/01/example';
const hint='На вечеринке холодильник оказался главным диджеем.';
const candidate=(title:string,id:string)=>({title,artist:'Band',category:'Рок',points:title === 'Song A' ? 70 : 20,hints:[],youtubeId:id,videoTitle:title,channel:'Band',verification:id?'verified':'missing'});
const providers:WizardProviders={
  generateSongs:async input=>({songs:[candidate('Song A','12345678901')].slice(0,input.count),sourcesFound:1,missing:Math.max(0,input.count-1)}),
  createHintReviewer:()=>async pending=>pending.map(t=>({index:t.index,hint,sourceUrl})),
};
test('wizard checkpoints songs and hints, retries safely, publishes exactly once and isolates owners',async()=>{
  const pg=await PGlite.create();const db=adapter(pg);
  try{
    await pg.exec(schemaSql);
    await pg.exec("INSERT INTO \"user\"(id,name,email) VALUES ('a','A','a@example.test'),('b','B','b@example.test')");
    const created=await createDraft(db,'a');
    let draft=await writeDraft(db,'a',created.id,0,{...normalizeSuggestions({...created.state,title:'Game',musicBrief:'Хиты 2000-х'},[{title:'Рок',musicBrief:'Рок-хиты'}]),confirmed:true});
    draft=await writeDraft(db,'a',draft.id,draft.revision,{...draft.state,categories:[{...draft.state.categories[0],targetCount:1}]});
    const signal=new AbortController().signal;
    draft=(await runWizardStepCore(db,'a',draft,'mock','mock',signal,providers)).draft;
    assert.equal(draft.state.tracks.length,1);assert.equal(draft.state.calls,1);assert.equal(draft.state.tracks[0].points,70);
    assert.deepEqual(await readDraft(db,'a'),draft);
    draft=(await runWizardStepCore(db,'a',draft,'mock','mock',signal,providers)).draft;
    assert.equal(draft.state.tracks[0].hints.length,1);assert.equal(draft.state.tracks[0].hintSourceUrl,sourceUrl);assert.equal(draft.state.calls,2);
    assert.deepEqual(await readDraft(db,'a'),draft);
    const trackId=draft.state.tracks[0].id;
    const before=draft.state.tracks[0];
    const failed=await refreshWizardTrackCore(db,'a',draft,trackId,'replaceTrack','mock','mock',signal,providers);
    assert.ok(failed.warning);assert.deepEqual(failed.draft.state.tracks[0],before);
    draft=failed.draft;
    const alternate:WizardProviders={...providers,generateSongs:async()=>({songs:[candidate('Song B','12345678902')],sourcesFound:1,missing:0})};
    draft=(await refreshWizardTrackCore(db,'a',draft,trackId,'replaceTrack','mock','mock',signal,alternate)).draft;
    assert.equal(draft.state.tracks[0].id,trackId);assert.equal(draft.state.tracks[0].title,'Song B');assert.equal(draft.state.tracks[0].introHint,'');assert.equal(draft.state.tracks[0].hintSourceUrl,undefined);assert.equal(draft.state.tracks[0].points,70);
    draft=(await runWizardStepCore(db,'a',draft,'mock','mock',signal,providers)).draft;
    await assert.rejects(publishWizard(db,'a',draft.id,draft.revision,true),WizardConflict);
    draft=await writeDraft(db,'a',draft.id,draft.revision,{...draft.state,review:{summary:'Готово',issues:[]}});
    await assert.rejects(publishWizard(db,'b',draft.id,draft.revision,true),WizardConflict);
    const published=await publishWizard(db,'a',draft.id,draft.revision,true);
    assert.ok(published.room&&published.token);
    assert.deepEqual(await publishWizard(db,'a',draft.id,draft.revision,true),published);
    assert.deepEqual(await latestWizardPublication(db,'a'),published);
    assert.equal(await latestWizardPublication(db,'b'),null);
    assert.equal(await readDraft(db,'a'),null);
    assert.equal((await db.query('SELECT id FROM rooms')).rows.length,1);
    const set=(await db.query<{songs:{title:string;category:string;hintSourceUrl?:string}[]}>('SELECT songs FROM game_sets WHERE id=$1',[published.setId])).rows[0];
    assert.equal(set.songs[0].title,'Song B');assert.equal(set.songs[0].category,'Рок');
    assert.equal(set.songs[0].hintSourceUrl,sourceUrl);
    const room=(await db.query<{state:{songs:{hintSourceUrl?:string}[]}}>('SELECT state FROM rooms WHERE id=$1',[published.room])).rows[0];
    assert.equal(room.state.songs[0].hintSourceUrl,undefined);
    assert.ok(await createDraft(db,'a'));
  }finally{await pg.close();}
});
test('a late provider response cannot restore a deleted wizard draft',async()=>{
  const pg=await PGlite.create();const db=adapter(pg);
  try{
    await pg.exec(schemaSql);await pg.exec("INSERT INTO \"user\"(id,name,email) VALUES ('a','A','a@example.test')");
    const created=await createDraft(db,'a');
    const draft=await writeDraft(db,'a',created.id,0,{...normalizeSuggestions({...created.state,title:'Game',musicBrief:'Хиты 2000-х'},[{title:'Рок',musicBrief:'Рок-хиты'}]),confirmed:true});
    const deleting:WizardProviders={...providers,generateSongs:async()=>{
      const active=await readDraft(db,'a');assert.ok(active);
      await deleteDraft(db,'a',active.id,active.revision);
      return {songs:[candidate('Song A','12345678901')],sourcesFound:1,missing:0};
    }};
    await assert.rejects(runWizardStepCore(db,'a',draft,'mock','mock',new AbortController().signal,deleting),WizardConflict);
    assert.equal(await readDraft(db,'a'),null);
  }finally{await pg.close();}
});
test('a failed hint replacement keeps the existing selected hint',async()=>{
  const pg=await PGlite.create();const db=adapter(pg);
  try{
    await pg.exec(schemaSql);await pg.exec("INSERT INTO \"user\"(id,name,email) VALUES ('a','A','a@example.test')");
    const created=await createDraft(db,'a');
    const state=normalizeSuggestions({...created.state,title:'Game',musicBrief:'Хиты 2000-х'},[{title:'Рок',musicBrief:'Рок-хиты'}]);
    const track:WizardTrack={id:crypto.randomUUID(),categoryId:state.categories[0].id!,title:'Song',artist:'Band',youtubeId:'12345678901',points:10,startSeconds:0,hints:[hint],introHint:hint,hintSourceUrl:sourceUrl,verification:'verified',hintAttempts:0};
    const draft=await writeDraft(db,'a',created.id,0,{...state,confirmed:true,tracks:[track]});
    const result=await refreshWizardTrackCore(db,'a',draft,track.id,'refreshHint','mock','mock',new AbortController().signal,{...providers,createHintReviewer:()=>async()=>[]});
    assert.ok(result.warning);assert.deepEqual(result.draft.state.tracks[0],track);
  }finally{await pg.close();}
});

test('wizard releases only its own request token, without keeping an idle account lease',async()=>{
  const pg=await PGlite.create();const db=adapter(pg);
  try{
    await pg.exec(schemaSql);
    await pg.exec("INSERT INTO \"user\"(id,name,email) VALUES ('a','A','a@example.test')");
    const draft=await createDraft(db,'a');
    assert.equal((await db.query(reserveLeaseSql,['a','first',draft.id])).rows.length,1);
    await db.query(releaseWizardStepSql,['a','wrong',draft.id]);
    assert.equal((await db.query('SELECT token FROM ai_work_leases WHERE user_id=$1',['a'])).rows.length,1);
    await db.query(releaseWizardStepSql,['a','first',draft.id]);
    assert.equal((await db.query('SELECT token FROM ai_work_leases WHERE user_id=$1',['a'])).rows.length,0);
    assert.deepEqual(await readDraft(db,'a'),draft);
    assert.equal((await db.query(reserveLeaseSql,['a','second',draft.id])).rows.length,1);
    await db.query(releaseWizardStepSql,['a','first',draft.id]);
    assert.equal((await db.query<{token:string}>('SELECT token FROM ai_work_leases WHERE user_id=$1',['a'])).rows[0].token,'second');
  }finally{await pg.close();}
});
test('a provider returning no candidates after draft deletion must not return a stale draft',async()=>{
  const pg=await PGlite.create();const db=adapter(pg);
  try{
    await pg.exec(schemaSql);await pg.exec("INSERT INTO \"user\"(id,name,email) VALUES ('a','A','a@example.test')");
    const created=await createDraft(db,'a');
    const draft=await writeDraft(db,'a',created.id,0,{...normalizeSuggestions({...created.state,title:'Game',musicBrief:'Хиты 2000-х'},[{title:'Рок',musicBrief:'Рок-хиты'}]),confirmed:true});
    const deleting:WizardProviders={...providers,generateSongs:async()=>{
      const active=await readDraft(db,'a');assert.ok(active);
      await deleteDraft(db,'a',active.id,active.revision);
      return {songs:[],sourcesFound:0,missing:5};
    }};
    await assert.rejects(runWizardStepCore(db,'a',draft,'mock','mock',new AbortController().signal,deleting),WizardConflict);
    assert.equal(await readDraft(db,'a'),null);
  }finally{await pg.close();}
});


test('partial wizard publication preserves unfinished songs and empty categories without review', async () => {
  const pg=await PGlite.create(); const db=adapter(pg);
  try {
    await pg.exec(schemaSql);
    await pg.exec("INSERT INTO \"user\"(id,name,email) VALUES ('a','A','a@example.test')");
    const created=await createDraft(db,'a');
    let draft=await writeDraft(db,'a',created.id,0,{...normalizeSuggestions({...created.state,title:'Partial game',musicBrief:'Хиты 2000-х'},[{title:'Рок',musicBrief:'Рок-хиты'},{title:'Поп',musicBrief:'Поп-хиты'}]),confirmed:true});
    const track:WizardTrack={id:crypto.randomUUID(),categoryId:draft.state.categories[0].id!,title:'Song A',artist:'Band',points:10,startSeconds:0,youtubeId:'',hints:[],introHint:'',verification:'missing',hintAttempts:0};
    draft=await writeDraft(db,'a',draft.id,draft.revision,{...draft.state,tracks:[track],review:null});
    await assert.rejects(publishWizard(db,'a',draft.id,draft.revision,true),WizardConflict);
    const published=await publishWizard(db,'a',draft.id,draft.revision,false);
    const set=(await db.query<{songs:{youtubeId:string;introHint:string;title:string}[];categories:{title:string}[]}>('SELECT songs,categories FROM game_sets WHERE id=$1',[published.setId])).rows[0];
    assert.equal(set.songs.length,1); assert.equal(set.songs[0].title,'Song A');
    assert.equal(set.songs[0].youtubeId,''); assert.equal(set.songs[0].introHint,'');
    assert.equal(set.categories.length,2); assert.equal(set.categories[1].title,'Поп');
    assert.equal((await db.query('SELECT id FROM rooms')).rows.length,0);
    assert.deepEqual(await publishWizard(db,'a',draft.id,draft.revision,false),published);
  } finally { await pg.close(); }
});


test('manual save accepts unfinished songs but save-and-start rejects them', () => {
  const fields={title:'Partial',description:'',songs:[{title:'',artist:'Band',youtubeId:'',points:10}]};
  assert.equal(saveGameActionSchema.safeParse({...fields,action:'save'}).success,true);
  assert.equal(saveAndStartActionSchema.safeParse({...fields,action:'saveAndStart',requestId:crypto.randomUUID()}).success,false);
  const playable={...fields,songs:[{title:'Song',artist:'Band',youtubeId:'12345678901',points:10}]};
  assert.equal(saveAndStartActionSchema.safeParse({...playable,action:'saveAndStart',requestId:crypto.randomUUID()}).success,true);
});
