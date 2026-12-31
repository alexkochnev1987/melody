'use client';
import { ErrorToast } from '../../components/toast-provider';
import Link from 'next/link';
import SiteNavigation from '@/app/components/site-navigation';
import { useRouter } from 'next/navigation';
import { useCallback,useEffect,useRef,useState } from 'react';
import { canSuggestCategories, wizardConfigSchema, changedCategoryIds, nextWizardStep, wizardPublicationStatus, MAX_WIZARD_CALLS, MAX_PARALLEL_TRACKS, type WizardDraft, type WizardState, type WizardAction, type WizardTrack } from '@/lib/ai-game/wizard-model';
import type { Publication } from '@/lib/ai-game/wizard-publication';
import { authClient } from '@/lib/auth-client';
import HintSourceLink from '../../components/hint-source-link';
import WizardTrackEditor from './track-editor';
import WizardVideoPreview from './video-preview';
import styles from './wizard.module.css';

type Result={draft:WizardDraft|null;warning?:string;publication?:Publication};
class RequestError extends Error{constructor(message:string,public status:number){super(message);}}
async function request(action?:WizardAction):Promise<Result>{
  const response=await fetch('/api/ai-game',action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)}:{cache:'no-store'});
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw new RequestError(result?.error??'Не удалось загрузить AI-конструктор.',response.status);
  return result as Result;
}
const identity=(draft:WizardDraft)=>({id:draft.id,revision:draft.revision});
export default function AIWizardPage(){
  const router=useRouter();
  const [draft,setDraft]=useState<WizardDraft|null>(null);
  const [local,setLocal]=useState<WizardState|null>(null);
  const [busy,setBusy]=useState(false);
  const [trackJobs,setTrackJobs]=useState<Record<string,{kind:'replaceTrack'|'refreshHint'|'addAITrack';message?:string;running:boolean}>>({});
  const runningTracks=useRef(new Set<string>());
  const latestDraft=useRef<WizardDraft|null>(null);
  const activeCount=Object.values(trackJobs).filter(job=>job.running).length;
  const wholeBusy=busy||activeCount>0;
  const [loading,setLoading]=useState(true);
  const [available,setAvailable]=useState(false);
  const [loginNeeded,setLoginNeeded]=useState(false);
  const [error,setError]=useState('');
  const [note,setNote]=useState('');
  const [progress,setProgress]=useState('');
  const [answers,setAnswers]=useState<string[]>([]);
  const [editing,setEditing]=useState<{categoryId:string;trackId?:string}|null>(null);
  const [preview,setPreview]=useState<{categoryId:string;trackId:string}|null>(null);
  const [ack,setAck]=useState(false);
  const [publication,setPublication]=useState<Publication|null>(null);
  const pending=useRef(false);
  const pause=useRef(false);
  const receive=useCallback((result:Result)=>{
    latestDraft.current=result.draft;
    setDraft(result.draft);setLocal(result.draft?.state??null);setNote(result.warning??'');
    setAnswers(result.draft?.state.dialogue?.answers??[]);setAck(false);
    setPublication(result.publication??null);
  },[]);
  const load=useCallback(async()=>{
    const result=await request();receive(result);setAvailable(true);setLoginNeeded(false);
  },[receive]);
  useEffect(()=>{
    let cancelled=false;
    request().then(result=>{if(!cancelled){receive(result);setAvailable(true);}})
      .catch(error=>{if(!cancelled){setError(error.message);setLoginNeeded(error instanceof RequestError&&error.status===401);}})
      .finally(()=>{if(!cancelled)setLoading(false);});
    return()=>{cancelled=true;pause.current=true;};
  },[receive]);
  async function perform(task:()=>Promise<void>){
    if(pending.current||runningTracks.current.size)return;
    pending.current=true;setBusy(true);setError('');setNote('');setProgress('');
    try{await task();}catch(error){
      setError(error instanceof Error?error.message:'Не удалось выполнить действие.');
      // A provider attempt may have advanced the revision before failing.
      // Refresh only on conflicts/provider failures, not on local validation.
      if(error instanceof TypeError||(error instanceof RequestError&&(error.status===404||error.status===409||error.status>=500))){
        try{await load();}catch{/* Keep the existing editor visible. */}
      }
    }finally{pending.current=false;setBusy(false);setProgress('');}
  }
  const dirty=Boolean(draft&&local&&JSON.stringify(draft.state)!==JSON.stringify(local));
  function mergeTrackResponse(result:Result){
    const next=result.draft;
    if(!next||latestDraft.current?.id!==next.id||latestDraft.current.revision>next.revision)return;
    latestDraft.current=next;setDraft(next);setLocal(next.state);setAck(false);
  }
  async function searchTrack(track:WizardTrack,kind:'replaceTrack'|'refreshHint'){
    const current=latestDraft.current;
    if(!current)return;
    await searchIndependent(track.id,kind,{action:kind,...identity(current),trackId:track.id,expectedTrack:track,requestId:crypto.randomUUID()});
  }
  async function addAITrack(categoryId:string){
    const current=latestDraft.current;if(!current)return;
    await searchIndependent(`add:${categoryId}`,'addAITrack',{action:'addAITrack',...identity(current),categoryId,requestId:crypto.randomUUID()});
  }
  async function searchIndependent(jobId:string,kind:'replaceTrack'|'refreshHint'|'addAITrack',action:WizardAction){
    if(pending.current||dirty||runningTracks.current.has(jobId)||runningTracks.current.size>=MAX_PARALLEL_TRACKS)return;
    if(kind==='replaceTrack'&&!window.confirm('Подобрать другую песню? Текущая останется, если замена не найдена.'))return;
    runningTracks.current.add(jobId);
    setTrackJobs(previous=>({...previous,[jobId]:{kind,running:true}}));
    setAck(false);
    let message='';
    try{
      // Retry an ambiguous network failure with the same operation ID, not a second credit reservation.
      const result=await request(action).catch(error=>{if(error instanceof TypeError)return request(action);throw error;});
      mergeTrackResponse(result);
      message=result.warning??'';
    }catch(error){
      message=error instanceof Error?error.message:'Не удалось завершить поиск.';
      try{mergeTrackResponse(await request());}catch{/* Keep the original song visible. */}
    }finally{
      runningTracks.current.delete(jobId);
      setTrackJobs(previous=>({...previous,[jobId]:{kind,running:false,message}}));
    }
  }
  const valid=Boolean(local&&wizardConfigSchema.safeParse(local).success);
  const total=local?.categories.reduce((n,c)=>n+c.targetCount,0)??0;
  const readiness=local?wizardPublicationStatus(local):null;
  const problems=readiness?.problems??[];
  const warnings=readiness?.warnings??[];
  const hintsReady=local?.tracks.filter(t=>t.introHint).length??0;
  async function save():Promise<WizardDraft>{
    if(!draft||!local)throw new Error('Сначала создай черновик.');
    const parsed=wizardConfigSchema.safeParse(local);
    if(!parsed.success)throw new Error(parsed.error.issues[0]?.message??'Проверь настройки.');
    const affected=changedCategoryIds(draft.state,parsed.data);
    const discard=draft.state.tracks.some(t=>affected.has(t.categoryId));
    if(discard&&!window.confirm('Изменение удалит песни только затронутых категорий. Продолжить?'))throw new Error('Изменения не сохранены.');
    if(draft.state.tracks.some(t=>t.hints.length)&&(draft.state.humorStyle!==parsed.data.humorStyle||draft.state.humorBrief!==parsed.data.humorBrief)&&!window.confirm('Изменение стиля сбросит подсказки AI. Твои ручные правки останутся. Продолжить?'))throw new Error('Изменения не сохранены.');
    const result=await request({action:'save',...identity(draft),state:parsed.data,discardChanged:discard});
    receive(result);if(!result.draft)throw new Error('Черновик не найден.');return result.draft;
  }
  async function withSaved(action:'dialogue'|'categories'|'confirm'){
    if(!draft)return;
    const current=dirty?await save():draft;
    receive(await request({action,...identity(current)}));
  }
  async function generate(){
    if(!draft||dirty)return;
    pause.current=false;let current=draft;
    while(!pause.current){
      const step=nextWizardStep(current.state);
      if(!step)break;
      setProgress(step.kind==='songs'?'Подбор песен: '+current.state.categories.find(c=>c.id===step.categoryId)?.title:'Подсказки: '+step.trackIds.length+' песен');
      const result=await request({action:'next',...identity(current)});
      receive(result);
      if(!result.draft||result.warning)break;
      current=result.draft;
    }
    if(pause.current)setNote('Генерация остановлена после текущего шага. Можно продолжить.');
  }
  function edit(update:Partial<WizardState>){setLocal(current=>current?{...current,...update}:current);setAck(false);}
  function editCategory(index:number,update:Partial<WizardState['categories'][number]>){
    setLocal(current=>current?{...current,categories:current.categories.map((c,i)=>i===index?{...c,...update}:c)}:current);setAck(false);
  }
  async function publish(launch:boolean){
    if(!draft||dirty||!ack||problems.length)return;
    const result=await request({action:'publish',...identity(draft),launch,acknowledged:true});
    receive(result);
    if(result.publication?.room&&result.publication.token){
      localStorage.setItem('melody-session',JSON.stringify({room:result.publication.room,token:result.publication.token,role:'host'}));
      router.push('/?room='+encodeURIComponent(result.publication.room));
    }
  }
  return <main className="shell admin-shell">
    <header><Link className="brand" href="/">♫ melody<span className="brand-dot">.</span></Link><SiteNavigation /></header>
    <div className={styles.head}><span className="eyebrow">AI-КОНСТРУКТОР</span><h1>Создай музыкальную игру</h1><p className="muted">От общей идеи к готовому набору. Черновик хранится отдельно от ручного редактора.</p></div>
    {loading&&<p role="status">Загружаем черновик…</p>}
    <ErrorToast message={error} />
    {error&&draft&&<button className="secondary" disabled={wholeBusy} onClick={()=>perform(load)}>Обновить черновик</button>}
    {note&&<p className={styles.status} role="status">{note}</p>}
    {loginNeeded&&<button onClick={()=>perform(async()=>{await authClient.signIn.social({provider:'google',callbackURL:'/admin/ai-game'});})}>Войти через Google</button>}
    {!loading&&!available&&!loginNeeded&&<Link href="/admin">Вернуться к ручному редактору</Link>}
    {publication&&<section className="panel"><h2>Игра сохранена</h2><p>Набор доступен в твоей коллекции.</p><Link className="search-link" href="/admin/my-games">Открыть мои игры</Link>{publication.room&&publication.token&&<button className="secondary" onClick={()=>{localStorage.setItem('melody-session',JSON.stringify({room:publication.room,token:publication.token,role:'host'}));router.push('/?room='+encodeURIComponent(publication.room!));}}>Открыть созданную комнату</button>}</section>}
    {available&&!draft&&<section className="panel"><h2>Новая игра с AI</h2><p className="muted">На аккаунт можно создать один активный AI-черновик.</p><button disabled={wholeBusy} onClick={()=>perform(async()=>receive(await request({action:'create'})))}>Создать AI-черновик</button></section>}
    {draft&&local&&<>
      <section className="panel" aria-busy={wholeBusy}>
        <fieldset className={styles.fields} disabled={wholeBusy}>
          <h2>1. Идея игры</h2>
          <label>Название<input value={local.title} maxLength={100} onChange={e=>edit({title:e.target.value})}/></label>
          <label>Музыкальный запрос<textarea value={local.musicBrief} maxLength={500} placeholder="Для кого игра, какие эпохи, языки и жанры?" onChange={e=>edit({musicBrief:e.target.value})}/></label>
          <button className="secondary" disabled={wholeBusy||!valid||!canSuggestCategories(local)||local.tracks.length>0} onClick={()=>perform(()=>withSaved('dialogue'))}>Уточнить запрос с AI</button>
          {local.dialogue&&local.dialogue.questions.length>0&&!local.tracks.length&&<div className={styles.dialogue}>
            <strong>AI уточняет детали</strong>
            {local.dialogue.questions.map((q,i)=><label key={i}>{q}<textarea maxLength={300} value={answers[i]??''} onChange={e=>setAnswers(old=>old.map((a,j)=>j===i?e.target.value:a))}/></label>)}
            <button disabled={dirty||!answers.some(a=>a.trim())} onClick={()=>perform(async()=>receive(await request({action:'refine',...identity(draft),answers})))}>Сформировать итоговый запрос</button>
            <p className="hint">Можно пропустить вопросы и перейти к категориям.</p>
          </div>}
          <div className={styles.numbers}>
            <label>Количество категорий<input type="number" min={1} max={10} value={local.categoryCount||''} onChange={e=>edit({categoryCount:Number(e.target.value)})}/></label>
            <label>Стартовые баллы<input type="number" min={1} max={100000} value={local.startingPoints||''} onChange={e=>edit({startingPoints:Number(e.target.value)})}/></label>
          </div>
          <button disabled={wholeBusy||!valid||!canSuggestCategories(local)||local.tracks.length>0} onClick={()=>perform(()=>withSaved('categories'))}>{local.categories.length?'Предложить категории заново':'Предложить категории'}</button>
          <h2>2. Структура игры</h2>
          <p className="hint">Категорий: {local.categories.length} · песен: {total} из 100</p>
          <div className={styles.grid}>{local.categories.map((category,index)=><article className={styles.category} key={category.id??index}>
            <label>Название категории<input value={category.title} maxLength={60} onChange={e=>editCategory(index,{title:e.target.value})}/></label>
            <label>Музыкальное описание<textarea value={category.musicBrief} maxLength={500} onChange={e=>editCategory(index,{musicBrief:e.target.value})}/></label>
            <div className={styles.numbers}>
              <label>Песен<input type="number" min={1} max={30} value={category.targetCount||''} onChange={e=>editCategory(index,{targetCount:Number(e.target.value)})}/></label>
              <label>Баллы вручную или без оценки AI<input type="number" min={0} max={100000} value={category.points} onChange={e=>editCategory(index,{points:Number(e.target.value)})}/></label>
            </div>
            <button className="secondary" onClick={()=>edit({categories:local.categories.filter((_,i)=>i!==index)})}>Удалить категорию</button>
          </article>)}</div>
          <button className="secondary" disabled={local.categories.length>=10||total>=100} onClick={()=>edit({categories:[...local.categories,{id:crypto.randomUUID(),title:'',musicBrief:'',targetCount:Math.min(5,100-total),points:10}]})}>+ Добавить категорию</button>
          <details className={styles.category}><summary>Настройки подсказок</summary>
            <label>Стиль<select value={local.humorStyle} onChange={e=>edit({humorStyle:e.target.value as WizardState['humorStyle']})}><option value="conversational">Разговорный</option><option value="ironic">С иронией</option><option value="absurd">Абсурдный</option><option value="warm">Добрый</option></select></label>
            <label>Пожелания<textarea maxLength={300} value={local.humorBrief} onChange={e=>edit({humorBrief:e.target.value})}/></label>
          </details>
          <button className="secondary" disabled={!dirty||!valid} onClick={()=>perform(async()=>{await save();setNote('Черновик сохранён.');})}>Сохранить черновик</button>
          <button disabled={wholeBusy||!valid||!local.title.trim()||!canSuggestCategories(local)||!local.categories.length||(!dirty&&local.confirmed)} onClick={()=>perform(()=>withSaved('confirm'))}>{!dirty&&local.confirmed?'Структура подтверждена':'Подтвердить структуру'}</button>
          {!valid&&<p className="field-error">Проверь названия, количество и баллы.</p>}
        </fieldset>
        <p className="hint">{dirty?'Есть несохранённые изменения.':'Черновик сохранён в базе данных.'}</p>
      </section>
      <section className="panel" aria-busy={busy}>
        <h2>3. Наполнение игры</h2>
        <div className={styles.metrics}><span><strong>{local.tracks.length}/{total}</strong> песен</span><span><strong>{hintsReady}/{total}</strong> подсказок</span><span><strong>{local.calls}/{MAX_WIZARD_CALLS}</strong> AI-шагов автогенерации</span></div>
        <progress className={styles.progress} max={Math.max(total*2,1)} value={Math.min(total*2,local.tracks.length+hintsReady)}/>
        {progress&&<p role="status" aria-live="polite">{progress}</p>}
        <div className={styles.fields}>
          <button disabled={wholeBusy||dirty||!nextWizardStep(local)} onClick={()=>perform(generate)}>{local.tracks.length?'Продолжить генерацию':'Начать генерацию'}</button>
          {busy&&progress&&<button className="secondary" onClick={()=>{pause.current=true;setNote('Останавливаемся после текущего шага…');}}>Остановить после шага</button>}
          <p className="hint">Для новых песен AI оценивает сложность от 10 до 100 баллов. Для каждой песни AI готовит одну подсказку по источнику. Проверь её перед игрой.</p>
          <p className="hint">Каждый готовый пакет сохраняется. Можно закрыть страницу и продолжить позже. Лимит аккаунта — 100 AI-запросов в час.</p>
        </div>
        {local.calls>=MAX_WIZARD_CALLS-1&&<p className="hint">Лимит автогенерации достигнут. Можно заменять отдельные песни и подсказки за кредиты.</p>}
        {dirty&&<p className="hint">Сохрани изменения структуры, чтобы снова искать песни.</p>}
        {activeCount>0&&<p role="status" className={styles.trackQueue}>Идёт поиск: {activeCount} из {MAX_PARALLEL_TRACKS} · остальные песни можно просматривать</p>}
        {local.categories.filter(c=>c.id).map(c=>{
          const tracks=local.tracks.filter(t=>t.categoryId===c.id);
          return <details className={styles.trackGroup} key={c.id} onToggle={event=>{if(!event.currentTarget.open)setPreview(current=>current?.categoryId===c.id?null:current);}}>
            <summary>{c.title} · {tracks.length}/{c.targetCount} песен</summary>
            <fieldset className={styles.fields} disabled={busy||dirty}>
              {tracks.map(t=><article className={styles.category} key={t.id} aria-busy={trackJobs[t.id]?.running ?? false}>
                {editing?.trackId===t.id?<WizardTrackEditor track={t} points={c.points} busy={busy} previewOpen={preview?.trackId===t.id} onPreviewChange={open=>setPreview(current=>open?{categoryId:c.id!,trackId:t.id}:current?.trackId===t.id?null:current)} onCancel={()=>{setPreview(null);setEditing(null);}} onSave={track=>perform(async()=>{receive(await request({action:'editTrack',...identity(draft),trackId:t.id,track}));setPreview(null);setEditing(null);})}/>:<>
                  <strong>{t.title} — {t.artist}</strong>
                  {trackJobs[t.id]?.running?<div className={styles.trackLoading} role="status"><span className={styles.spinner} aria-hidden="true"/><span>{trackJobs[t.id].kind==='replaceTrack'?'Ищем другую песню…':'Ищем новую подсказку…'}<small>Текущая песня сохранена</small></span></div>:trackJobs[t.id]?.message?<p className={styles.trackWarning} role="status">{trackJobs[t.id].message}</p>:null}
                  <span className={t.youtubeId?'hint':'field-error'}>{t.verification==='verified'?'YouTube проверен по метаданным':t.youtubeId?'Видео добавлено вручную — проверь':'Видео не найдено'} · {t.points} баллов · начало {t.startSeconds} сек.</span>
                  {t.introHint&&<p>{t.introHint}</p>}
                  {t.hints.length === 1 && t.introHint === t.hints[0] && <HintSourceLink url={t.hintSourceUrl} />}
                  <WizardVideoPreview youtubeId={t.youtubeId} startSeconds={t.startSeconds} title={t.title} open={preview?.trackId===t.id} onOpenChange={open=>setPreview(current=>open?{categoryId:c.id!,trackId:t.id}:current?.trackId===t.id?null:current)}/>
                  <div className={styles.numbers}><button className="secondary" disabled={wholeBusy} onClick={()=>{setPreview(null);setEditing({categoryId:c.id!,trackId:t.id});}}>Изменить</button><button className="secondary" disabled={wholeBusy} onClick={()=>{if(window.confirm('Удалить эту песню?'))void perform(async()=>receive(await request({action:'removeTrack',...identity(draft),trackId:t.id})));}}>Удалить</button></div>
                  <button className="secondary" disabled={!!editing||trackJobs[t.id]?.running||activeCount>=MAX_PARALLEL_TRACKS} onClick={()=>void searchTrack(t,'refreshHint')}>{trackJobs[t.id]?.running&&trackJobs[t.id]?.kind==='refreshHint'?'Ищем подсказку…':t.introHint ? 'Перегенерировать подсказку' : 'Найти подсказку'}</button>
                  <button className="secondary" disabled={!!editing||trackJobs[t.id]?.running||activeCount>=MAX_PARALLEL_TRACKS} onClick={()=>void searchTrack(t,'replaceTrack')}>{trackJobs[t.id]?.running&&trackJobs[t.id]?.kind==='replaceTrack'?'Поиск…':'Заменить песню с AI'}</button>
                </>}
              </article>)}
              {editing && editing.categoryId===c.id&&!editing.trackId?<WizardTrackEditor points={c.points} busy={busy} previewOpen={preview?.trackId===`new:${c.id}`} onPreviewChange={open=>setPreview(current=>open?{categoryId:c.id!,trackId:`new:${c.id}`}:current?.trackId===`new:${c.id}`?null:current)} onCancel={()=>{setPreview(null);setEditing(null);}} onSave={track=>perform(async()=>{receive(await request({action:'addTrack',...identity(draft),categoryId:c.id!,track}));setPreview(null);setEditing(null);})}/>:<button className="secondary" disabled={wholeBusy||tracks.length>=c.targetCount} onClick={()=>{setPreview(null);setEditing({categoryId:c.id!});}}>+ Добавить песню</button>}
              <button className="secondary" disabled={!!editing||!local.confirmed||trackJobs[`add:${c.id}`]?.running||activeCount>=MAX_PARALLEL_TRACKS||(tracks.length>=c.targetCount&&(c.targetCount>=30||total>=100))} onClick={()=>void addAITrack(c.id!)}>{trackJobs[`add:${c.id}`]?.running?'Ищем песню…':'+ Добавить песню с AI'}</button>
              {trackJobs[`add:${c.id}`]?.running?<div className={styles.trackLoading} role="status"><span className={styles.spinner} aria-hidden="true"/>Ищем новую песню для категории…</div>:trackJobs[`add:${c.id}`]?.message?<p className={styles.trackWarning} role="status">{trackJobs[`add:${c.id}`].message}</p>:null}
              {tracks.length<c.targetCount&&(local.searchAttempts[c.id!]??0)>=3&&<button className="secondary" disabled={wholeBusy} onClick={()=>perform(async()=>receive(await request({action:'retry',...identity(draft),categoryId:c.id!})))}>Повторить поиск в категории</button>}
            </fieldset>
          </details>;
        })}
      </section>
      <section className="panel"><h2>4. Проверка и публикация</h2>
        {problems.length>0&&<div className={styles.status}>{problems.map(p=><p className="field-error" key={p}>{p}</p>)}</div>}
        <fieldset className={styles.fields} disabled={wholeBusy||dirty}>
          {warnings.length>0&&<div className={styles.status}>{warnings.map(w=><p className="hint" key={w}>{w}</p>)}</div>}
          <button className="secondary" disabled={wholeBusy||problems.length>0||warnings.length>0||local.calls>=MAX_WIZARD_CALLS} onClick={()=>perform(async()=>receive(await request({action:'review',...identity(draft)})))}>{local.review?'Повторить AI-проверку':'Проверить качество игры с AI'}</button>
          {local.review&&<div className={styles.status}><strong>AI-ревью</strong><p>{local.review.summary}</p>{local.review.issues.map((issue,i)=><p key={i}>{issue.severity==='warning'?'Замечание: ':'Совет: '}{issue.trackId?local.tracks.find(t=>t.id===issue.trackId)?.title+' — ':''}{issue.message}</p>)}</div>}
          {!local.review&&<p className="hint">AI-проверка необязательна. Игру можно сохранить после самостоятельной проверки{warnings.length?' даже с неполным наполнением':''}.</p>}
          <label className={styles.check}><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>Я проверил песни, видео, начало воспроизведения и подсказки{local.review?' и ознакомился с AI-ревью':''}.{readiness?.missingVideos?' Я согласен сохранить игру без песен, для которых не найдено видео.':''}</label>
          <button disabled={wholeBusy||problems.length>0||!ack} onClick={()=>perform(()=>publish(false))}>Сохранить готовую игру</button>
          <button className="secondary" disabled={wholeBusy||problems.length>0||!ack} onClick={()=>perform(()=>publish(true))}>Сохранить и создать комнату</button>
        </fieldset>
      </section>
      <button className="secondary" disabled={wholeBusy} onClick={()=>{if(window.confirm('Удалить AI-черновик и все его результаты?'))void perform(async()=>receive(await request({action:'delete',...identity(draft)})));}}>Удалить черновик</button>
    </>}
    {busy&&!progress&&<p role="status">Выполняется запрос…</p>}
  </main>;
}
