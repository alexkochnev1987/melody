'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { canSuggestCategories, wizardStateSchema, type WizardDraft, type WizardState, type WizardAction } from '@/lib/ai-game/wizard-model';
import styles from './wizard.module.css';

type Result = { draft: WizardDraft | null; warning?: string };
async function request(action?: WizardAction): Promise<Result> {
  const response = await fetch('/api/ai-game', action
    ? { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(action) }
    : { cache:'no-store' });
  const result = await response.json().catch(()=>null);
  if (!response.ok) throw new Error(result?.error ?? 'Не удалось загрузить AI-конструктор.');
  return result as Result;
}
export default function AIWizardPage() {
  const [draft,setDraft] = useState<WizardDraft|null>(null);
  const [local,setLocal] = useState<WizardState|null>(null);
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [available,setAvailable] = useState(false);
  const [error,setError] = useState('');
  const [note,setNote] = useState('');
  const pending = useRef(false);
  const receive = useCallback((result:Result) => {
    setDraft(result.draft); setLocal(result.draft?.state ?? null); setNote(result.warning ?? '');
  },[]);
  useEffect(()=>{
    let cancelled=false;
    request().then(result=>{
      if (!cancelled) { receive(result); setAvailable(true); }
    }).catch(error=>{ if (!cancelled) setError(error.message); }).finally(()=>{ if (!cancelled) setLoading(false); });
    return ()=>{ cancelled=true; };
  },[receive]);
  async function perform(task:()=>Promise<void>) {
    if (pending.current) return;
    pending.current=true; setBusy(true); setError(''); setNote('');
    try { await task(); } catch(error) { setError(error instanceof Error ? error.message : 'Не удалось выполнить действие.'); }
    finally { pending.current=false; setBusy(false); }
  }
  async function save(): Promise<WizardDraft> {
    if (!draft || !local) throw new Error('Сначала создай черновик.');
    const parsed = wizardStateSchema.safeParse(local);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Проверь настройки.');
    const result = await request({ action:'save', id:draft.id, revision:draft.revision, state:parsed.data });
    receive(result);
    if (!result.draft) throw new Error('Черновик не найден.');
    return result.draft;
  }
  const dirty = Boolean(draft && local && JSON.stringify(draft.state)!==JSON.stringify(local));
  const valid = Boolean(local && wizardStateSchema.safeParse(local).success);
  const total = local?.categories.reduce((n,c)=>n+c.targetCount,0) ?? 0;
  function edit(update:Partial<WizardState>) { setLocal(current=>current ? {...current,...update}:current); }
  function editCategory(index:number, update:Partial<WizardState['categories'][number]>) {
    setLocal(current=>current ? {...current,categories:current.categories.map((c,i)=>i===index?{...c,...update}:c)}:current);
  }
  return <main className="shell admin-shell">
    <header><Link className="brand" href="/">♫ melody<span className="brand-dot">.</span></Link><Link className="admin-link" href="/admin">Все игры</Link></header>
    <div className={styles.head}><span className="eyebrow">AI-КОНСТРУКТОР</span><h1>Создай музыкальную игру</h1><p className="muted">От общей идеи к готовому набору. Черновик хранится отдельно от ручного редактора.</p></div>
    {loading && <p role="status">Загружаем черновик…</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    {note && <p className="hint" role="status">{note}</p>}
    {!loading && !available && <Link href="/admin">Вернуться к ручному редактору</Link>}
    {available && !draft && <section className="panel"><h2>Новая игра с AI</h2><p className="muted">На аккаунт можно создать один активный AI-черновик.</p><button disabled={busy} onClick={()=>perform(async()=>receive(await request({action:'create'})))}>Создать AI-черновик</button></section>}
    {draft && local && <section className="panel" aria-busy={busy}>
      <fieldset className={styles.fields} disabled={busy}>
        <h2>1. Идея игры</h2>
        <label>Название<input value={local.title} maxLength={100} onChange={e=>edit({title:e.target.value})} /></label>
        <label>Музыкальный запрос<textarea value={local.musicBrief} maxLength={500} placeholder="Для кого игра, какие эпохи, языки и жанры?" onChange={e=>edit({musicBrief:e.target.value})} /></label>
        <div className={styles.numbers}>
          <label>Количество категорий<input type="number" min={1} max={10} value={local.categoryCount||''} onChange={e=>edit({categoryCount:Number(e.target.value)})} /></label>
          <label>Стартовые баллы<input type="number" min={1} max={100000} value={local.startingPoints||''} onChange={e=>edit({startingPoints:Number(e.target.value)})} /></label>
        </div>
        <button disabled={!valid || !canSuggestCategories(local)} onClick={()=>perform(async()=>{
          const current=dirty?await save():draft;
          receive(await request({action:'categories',id:current.id,revision:current.revision}));
        })}>{local.categories.length?'Предложить категории заново':'Предложить категории'}</button>
        <h2>2. Структура игры</h2>
        <p className="hint">Категорий: {local.categories.length} · песен: {total} из 100</p>
        <div className={styles.grid}>{local.categories.map((category,index)=><article className={styles.category} key={index}>
          <label>Название категории<input value={category.title} maxLength={60} onChange={e=>editCategory(index,{title:e.target.value})}/></label>
          <label>Музыкальное описание<textarea value={category.musicBrief} maxLength={500} onChange={e=>editCategory(index,{musicBrief:e.target.value})}/></label>
          <div className={styles.numbers}>
            <label>Песен<input type="number" min={1} max={30} value={category.targetCount||''} onChange={e=>editCategory(index,{targetCount:Number(e.target.value)})}/></label>
            <label>Баллы песни<input type="number" min={0} max={100000} value={category.points} onChange={e=>editCategory(index,{points:Number(e.target.value)})}/></label>
          </div>
          <button className="secondary" onClick={()=>edit({categories:local.categories.filter((_,i)=>i!==index)})}>Удалить категорию</button>
        </article>)}</div>
        <button className="secondary" disabled={local.categories.length>=10||total>=100} onClick={()=>edit({categories:[...local.categories,{title:'',musicBrief:'',targetCount:Math.min(5,100-total),points:10}]})}>+ Добавить категорию</button>
        <button disabled={!dirty||!valid} onClick={()=>perform(async()=>{ await save(); setNote('Черновик сохранён.'); })}>Сохранить черновик</button>
        {!valid && <p className="field-error">Проверь названия, количество и баллы.</p>}
        <button className="secondary" onClick={()=>{ if(window.confirm('Удалить AI-черновик?')) void perform(async()=>receive(await request({action:'delete',id:draft.id,revision:draft.revision}))); }}>Удалить черновик</button>
      </fieldset>
      {busy && <p role="status">Выполняется запрос…</p>}
      <p className="hint">{dirty?'Есть несохранённые изменения.':'Черновик сохранён в базе данных.'}</p>
    </section>}
    <p className="hint">Первая итерация конструктора: структура и сохранение черновика. Подбор песен и подсказок, диалог и проверка качества пока не подключены.</p>
  </main>;
}
