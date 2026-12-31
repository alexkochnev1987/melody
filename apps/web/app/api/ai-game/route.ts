import { refreshCatalogAfterSave } from '@/lib/song-library-refresh';
import { getAuth } from '@/lib/auth';
import { database } from '@/lib/db';
import { acquireAI, AIAdmissionError } from '@/lib/ai-game/admission';
import { suggestCategories } from '@/lib/ai-game/category-generator';
import { wizardEnabled } from '@/lib/ai-game/wizard-feature';
import { wizardActionSchema, canSuggestCategories, normalizeSuggestions, applyWizardConfig, generationProblems, nextWizardStep, MAX_WIZARD_CALLS, type WizardState, type WizardTrack } from '@/lib/ai-game/wizard-model';
import { readDraft, createDraft, requireDraft, writeDraft, deleteDraft, WizardConflict, lockWizardOwner } from '@/lib/ai-game/wizard-store';
import { clarifyBrief, refineBrief, reviewGame } from '@/lib/ai-game/wizard-ai';
import { runWizardStep, refreshWizardTrack, runParallelTrackCore, addParallelTrackCore, parallelTrackProviders } from '@/lib/ai-game/wizard-step';
import { songKey } from '@/lib/ai-game/song-selection';
import { publishWizard, latestWizardPublication } from '@/lib/ai-game/wizard-publication';
import { createHash } from 'node:crypto';
import { CreditError, completedCreditOperation, reserveCredits, settleCredits, settleCreditsInTransaction } from '@/lib/billing/credit-operations';
import { liveBillingMode } from '@/lib/billing/live-config';
import { acquireTrackLease, releaseTrackLease, assertNoTrackWork } from '@/lib/ai-game/track-admission';
import { reserveProviderBudget } from '@/lib/ai-game/provider-budget';

export const maxDuration = 300;
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
function billingId(value:string){
  const h=createHash('sha256').update(value).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;
}
async function owner(req: Request) {
  if (!wizardEnabled()) throw new WizardConflict('AI-конструктор пока недоступен.', 404);
  const session = await (await getAuth()).api.getSession({ headers:req.headers });
  if (!session) throw new WizardConflict('Войди через Google, чтобы создать игру.', 401);
  return session.user.id;
}
function failure(error: unknown) {
  if(error instanceof CreditError)return json({error:error.message},error.status);
  if (error instanceof WizardConflict || error instanceof AIAdmissionError) return json({ error:error.message },error.status);
  console.error('AI wizard request failed:',error instanceof Error ? error.name : 'UnknownError');
  return json({ error:'Не удалось выполнить действие. Сохранённый черновик не потерян; обнови его перед повтором.' },502);
}
function assertUnique(tracks:WizardTrack[]){
  if(new Set(tracks.map(songKey)).size!==tracks.length)throw new WizardConflict('Такая песня уже есть в игре.',400);
  const ids=tracks.map(t=>t.youtubeId).filter(Boolean);
  if(new Set(ids).size!==ids.length)throw new WizardConflict('Такое YouTube-видео уже есть в игре.',400);
}
export async function GET(req: Request) {
  try {
    const userId = await owner(req);
    const db=await database();
    const draft=await readDraft(db,userId);
    return json({draft,...(!draft?{publication:await latestWizardPublication(db,userId)}:{})});
  } catch (error) { return failure(error); }
}
export async function POST(req: Request) {
  let release: (() => Promise<void>) | undefined;
  let reserved:{id:string;token:string;user:string}|undefined;
  let providerFinished=false;
  try {
    const userId = await owner(req);
    const parsed = wizardActionSchema.safeParse(await req.json().catch(()=>null));
    if (!parsed.success) return json({ error:'Проверь настройки черновика.' },400);
    const action = parsed.data;
    const db = await database();
    const billingMode=liveBillingMode();
    if(billingMode==='broken')return json({error:'Оплата временно недоступна.'},503);
    const billable=billingMode==='ready'&&
      (action.action==='next'||action.action==='replaceTrack'||action.action==='refreshHint'||action.action==='addAITrack');
    const opId=billable?billingId(JSON.stringify([userId,action])):null;
    if(opId){
      const cached=await completedCreditOperation(db,userId,opId);
      if(cached!==undefined)return json(cached);
    }
    if (action.action === 'create') return json({ draft:await createDraft(db,userId) });
    if (action.action === 'delete') {
      await deleteDraft(db,userId,action.id,action.revision);
      return json({ draft:null });
    }
    if(action.action==='publish'){
      const publication=await publishWizard(db,userId,action.id,action.revision,action.launch);
      refreshCatalogAfterSave(db,userId,publication.setId);
      return json({draft:null,publication});
    }
    if(action.action==='addAITrack'||((action.action==='replaceTrack'||action.action==='refreshHint')&&action.expectedTrack&&action.requestId)){
      const adding=action.action==='addAITrack';
      const expected=adding?null:action.expectedTrack!;
      if(!adding&&expected?.id!==action.trackId)throw new WizardConflict('Неверная песня.',400);
      const trackId=adding?`add:${action.categoryId}`:action.trackId;
      const key=process.env.OPENAI_API_KEY;
      if(!key)throw new WizardConflict('Не настроен OPENAI_API_KEY.',503);
      if(action.action!=='refreshHint'&&!process.env.YOUTUBE_API_KEY)throw new WizardConflict('Не настроен YOUTUBE_API_KEY.',503);
      const lease=await db.transaction(async tx=>{
        if(billingMode==='ready'&&await reserveProviderBudget(tx,Number(process.env.AI_MONTHLY_BUDGET_CENTS??'1000'))==='monthly')throw new WizardConflict('Лимит расходов на AI в этом месяце достигнут.',503);
        return acquireTrackLease(tx,userId,action.id,trackId,crypto.randomUUID(),expected,action.revision,adding?action.categoryId:undefined);
      });
      release=()=>releaseTrackLease(db,lease);
      const run=(settle?:Parameters<typeof runParallelTrackCore>[8])=>adding
        ?addParallelTrackCore(db,lease,action.categoryId,key,process.env.YOUTUBE_API_KEY!,req.signal,parallelTrackProviders,settle)
        :runParallelTrackCore(db,lease,expected!,action.action,key,process.env.YOUTUBE_API_KEY,req.signal,parallelTrackProviders,settle);
      if(opId){
        const hash=createHash('sha256').update(JSON.stringify(action)).digest('hex');
        const held=await reserveCredits(db,userId,opId,action.action==='addAITrack'?'wizard_songs':action.action==='replaceTrack'?'replace_song':'replace_hint',hash,1);
        if(held.kind==='complete')return json(held.result);
        reserved={id:opId,token:held.token,user:userId};
        const result=await run((tx,value)=>settleCreditsInTransaction(tx,userId,opId,held.token,value.warning?0:1,value));
        providerFinished=true;
        return json(result);
      }
      return json(await run());
    }
    if(['save','confirm','editTrack','addTrack','removeTrack','retry'].includes(action.action))return await db.transaction(async tx=>{
      await lockWizardOwner(tx,userId);
      await assertNoTrackWork(tx,userId);
      const first = await requireDraft(tx,userId,action.id,action.revision);
      const state=first.state;
      const save=(next:WizardState)=>writeDraft(tx,userId,first.id,first.revision,next);
      if (action.action === 'save') {
        let next;
        try{next=applyWizardConfig(state,action.state,action.discardChanged);}catch(error){throw new WizardConflict(error instanceof Error?error.message:'Проверь настройки.',400);}
        return json({draft:await save(next)});
      }
      if(action.action==='confirm'){
        if(!canSuggestCategories(state)||!state.title||!state.categories.length||state.categories.some(c=>!c.id))throw new WizardConflict('Укажи название, музыкальный запрос и категории.',400);
        return json({draft:await save({...state,confirmed:true})});
      }
      if(action.action==='editTrack'||action.action==='addTrack'||action.action==='removeTrack'){
        let tracks=state.tracks;
        if(action.action==='addTrack'){
          const category=state.categories.find(c=>c.id===action.categoryId);
          if(!category||tracks.filter(t=>t.categoryId===category.id).length>=category.targetCount||tracks.length>=100)throw new WizardConflict('В категории нет свободных мест.',400);
          tracks=[...tracks,{...action.track,id:crypto.randomUUID(),categoryId:action.categoryId,verification:action.track.youtubeId?'manual':'missing',hintAttempts:0}];
        }else{
          const old=tracks.find(t=>t.id===action.trackId);
          if(!old)throw new WizardConflict('Песня не найдена.',404);
          if(action.action==='removeTrack')tracks=tracks.filter(t=>t.id!==old.id);
          else {
            const identityChanged=action.track.title!==old.title||action.track.artist!==old.artist;
            tracks=tracks.map(t=>t.id!==old.id?t:{...t,...action.track,
              hints:identityChanged?[]:action.track.hints,
              hintSourceUrl:!identityChanged && old.hints.length === 1 && action.track.hints.length === 1 && old.hints[0] === action.track.hints[0] ? old.hintSourceUrl : undefined,
              introHint:identityChanged&&old.hints.includes(action.track.introHint)?'':action.track.introHint,
              verification:!action.track.youtubeId?'missing':action.track.youtubeId===old.youtubeId&&!identityChanged?old.verification:'manual',hintAttempts:0});
          }
        }
        assertUnique(tracks);
        const removed=action.action==='removeTrack'?state.tracks.find(t=>t.id===action.trackId):undefined;
        const searchAttempts=removed?{...state.searchAttempts,[removed.categoryId]:0}:state.searchAttempts;
        return json({draft:await save({...state,tracks,searchAttempts,review:null})});
      }
      if(action.action==='retry'){
        const category=state.categories.find(c=>c.id===action.categoryId);
        const track=state.tracks.find(t=>t.id===action.trackId);
        if(Boolean(category)===Boolean(track))throw new WizardConflict('Выбери категорию или песню.',400);
        return json({draft:await save({...state,review:null,
          searchAttempts:category?{...state.searchAttempts,[category.id!]:0}:state.searchAttempts,
          tracks:track?state.tracks.map(t=>t.id===track.id?{...t,hintAttempts:0,hints:[],introHint:'',hintSourceUrl:undefined}:t):state.tracks})});
      }
      throw new WizardConflict('Неизвестное действие.',400);
    });
    const first=await requireDraft(db,userId,action.id,action.revision);
    const state=first.state;
    if (state.calls>=(action.action==='review'?MAX_WIZARD_CALLS:MAX_WIZARD_CALLS-1)) throw new WizardConflict('Лимит AI-операций для черновика исчерпан. Дополни игру вручную.',429);
    if (!canSuggestCategories(state)) throw new WizardConflict('Опиши музыку для всей игры (от 5 символов).',400);
    if((action.action==='dialogue'||action.action==='refine'||action.action==='categories')&&state.tracks.length)throw new WizardConflict('Сначала сохрани изменение структуры с явным подтверждением замены затронутых песен.',400);
    if(action.action==='refine'&&(!state.dialogue||action.answers.length!==state.dialogue.questions.length))throw new WizardConflict('Ответь на предложенные вопросы.',400);
    if(action.action==='review'&&generationProblems(state).length)throw new WizardConflict('Сначала заполни игру и исправь недостающие данные.',400);
    if(action.action==='next'&&!nextWizardStep(state))throw new WizardConflict('Нет доступных шагов.',400);
    const key = process.env.OPENAI_API_KEY;
    if (!key) return json({ error:'Не настроен OPENAI_API_KEY.' },503);
    release = await acquireAI(userId,action.id,{ wizard:true });
    let draft = await requireDraft(db,userId,action.id,action.revision);
    if(opId&&(action.action==='next'||action.action==='replaceTrack'||action.action==='refreshHint')){
      const step=action.action==='next'?nextWizardStep(draft.state):null;
      if(action.action==='next'&&!step)throw new WizardConflict('Нет доступных шагов.',400);
      const count=step?.kind==='songs'?step.count:step?.kind==='hints'?step.trackIds.length:1;
      const kind=step?.kind==='songs'?'wizard_songs':step?.kind==='hints'?'wizard_hints':action.action==='replaceTrack'?'replace_song':'replace_hint';
      const hash=createHash('sha256').update(JSON.stringify(action)).digest('hex');
      const held=await reserveCredits(db,userId,opId,kind,hash,count);
      if(held.kind==='complete')return json(held.result);
      reserved={id:opId,token:held.token,user:userId};
      const result=action.action==='next'
        ?await runWizardStep(db,userId,draft,key,process.env.YOUTUBE_API_KEY,req.signal)
        :await refreshWizardTrack(db,userId,draft,action.trackId,action.action,key,process.env.YOUTUBE_API_KEY,req.signal);
      providerFinished=true;
      let used=0;
      if(step?.kind==='songs'){
        const before=new Set(draft.state.tracks.map(t=>t.id));
        used=result.draft.state.tracks.filter(t=>!before.has(t.id)&&t.verification==='verified').length;
      }else if(step?.kind==='hints'){
        const before=new Map(draft.state.tracks.map(t=>[t.id,t.introHint]));
        used=result.draft.state.tracks.filter(t=>step.trackIds.includes(t.id)&&!before.get(t.id)&&Boolean(t.introHint)).length;
      }else if(!result.warning)used=1;
      await settleCredits(db,userId,opId,held.token,used,result);
      return json(result);
    }
    if(action.action==='next')return json(await runWizardStep(db,userId,draft,key,process.env.YOUTUBE_API_KEY,req.signal));
    if(action.action==='replaceTrack'||action.action==='refreshHint')return json(await refreshWizardTrack(db,userId,draft,action.trackId,action.action,key,process.env.YOUTUBE_API_KEY,req.signal));
    // Charge an attempt before external I/O, so a dropped response cannot undo it.
    draft=await writeDraft(db,userId,draft.id,draft.revision,{...draft.state,calls:draft.state.calls+1});
    let next=draft.state;
    let warning='';
    if(action.action==='dialogue'){
      const questions=await clarifyBrief(next,key,req.signal);
      next={...next,dialogue:{questions,answers:questions.map(()=> '')}};
      if(!questions.length)warning='Музыкальный запрос уже достаточно подробный.';
    }else if(action.action==='refine'){
      const refined=await refineBrief(next,action.answers,key,req.signal);
      next={...next,...refined,dialogue:{questions:next.dialogue!.questions,answers:action.answers},categories:[],confirmed:false,searchAttempts:{},review:null};
    }else if(action.action==='review'){
      next={...next,review:await reviewGame(next,key,req.signal)};
    }else if(action.action==='categories'){
      const result=await suggestCategories({musicBrief:next.musicBrief,count:next.categoryCount,existingCategories:[]},key,req.signal);
      if(!result.categories.length)return json({draft:await requireDraft(db,userId,draft.id,draft.revision),warning:'Подходящих категорий не найдено. Уточни запрос.'});
      next=normalizeSuggestions(next,result.categories);
      warning=result.missing?'Получено не все запрошенные категории: можно дополнить вручную.':'';
    }
    return json({draft:await writeDraft(db,userId,draft.id,draft.revision,next),warning});
  } catch (error) {
    if(reserved&&!providerFinished){
      try{await settleCredits(await database(),reserved.user,reserved.id,reserved.token,0,null);}
      catch(cause){console.error('Wizard credit release failed:',cause instanceof Error?cause.name:'UnknownError');}
    }
    return failure(error);
  }
  finally { try{await release?.();}catch(cause){console.error('AI lease release failed:',cause instanceof Error?cause.name:'UnknownError');} }
}
