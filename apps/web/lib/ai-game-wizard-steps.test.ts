import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialWizardState, normalizeSuggestions, applyWizardConfig, nextWizardStep, generationProblems, MAX_WIZARD_CALLS, type WizardState, type WizardTrack } from './ai-game/wizard-model.ts';

function game():WizardState{
  return {...normalizeSuggestions({...initialWizardState,title:'Вечеринка',musicBrief:'Хиты 2000-х'},[{title:'Рок',musicBrief:'Рок-хиты'},{title:'Поп',musicBrief:'Поп-хиты'}]),confirmed:true};
}
function track(categoryId:string):WizardTrack{return {id:crypto.randomUUID(),categoryId,title:'Song',artist:'Band',youtubeId:'12345678901',points:10,startSeconds:0,hints:[],introHint:'',verification:'verified',hintAttempts:0};}
test('backend derives next step from saved state and limits attempts and budget',()=>{
  const state=game();const [a,b]=state.categories;
  assert.equal(nextWizardStep({...state,confirmed:false}),null);
  assert.deepEqual(nextWizardStep(state),{kind:'songs',categoryId:a.id,count:5});
  const partial={...state,tracks:[track(a.id!)],searchAttempts:{[a.id!]:3}};
  assert.deepEqual(nextWizardStep(partial),{kind:'songs',categoryId:b.id,count:5});
  const exhausted={...partial,searchAttempts:{...partial.searchAttempts,[b.id!]:3}};
  assert.deepEqual(nextWizardStep(exhausted),{kind:'hints',trackIds:[partial.tracks[0].id]});
  assert.equal(nextWizardStep({...exhausted,calls:MAX_WIZARD_CALLS}),null);
  assert.ok(generationProblems(exhausted).length);
});
test('category rename preserves tracks; semantic edit requires explicit discard',()=>{
  const state=game();const [a,b]=state.categories;
  state.tracks=[track(a.id!),{...track(b.id!),title:'Other',youtubeId:'12345678902'}];
  const renamed=applyWizardConfig(state,{...state,categories:[{...a,title:'Гитары'},b]},false);
  assert.equal(renamed.tracks.length,2);
  assert.equal(renamed.categories[0].id,a.id);
  assert.equal(renamed.confirmed,false);
  const changed={...state,categories:[{...a,musicBrief:'Другая музыка'},b]};
  assert.throws(()=>applyWizardConfig(state,changed,false));
  const replaced=applyWizardConfig(state,changed,true);
  assert.deepEqual(replaced.tracks.map(t=>t.categoryId),[b.id]);
  assert.equal(replaced.review,null);
});
test('stored state ignores injected tracks and preserves internal counters on config save',()=>{
  const state=game();state.calls=7;state.tracks=[track(state.categories[0].id!)];
  const config={...state,title:'New',tracks:[],calls:0};
  const next=applyWizardConfig(state,config,false);
  assert.equal(next.calls,7);assert.equal(next.tracks.length,1);
});
