'use client';
import { useState, type ReactNode } from 'react';
import { musicKey, type CategorySuggestion } from '@/lib/ai-game/categories';
import { editableCategorySchema, type EditableCategory } from '@/lib/ai-game/game-metadata';
import { categoryTarget, countCategory, type CategoryJob, type EditorTrack } from '@/lib/ai-game/manual-generation';
import styles from './manual-generation-panel.module.css';
import layoutStyles from '../components/ui/layout.module.css';

type Props = {
  brief: string;
  categories: EditableCategory[];
  songs: EditorTrack[];
  busy: boolean;
  onBrief: (brief: string) => void;
  onCategories: (categories: EditableCategory[], rename?: { from: string; to: string }) => void;
  onSuggest: (count: number, onResult: (suggestions: CategorySuggestion[], missing: number) => void) => void;
  onLibrary?: (category: string) => void;
  onGenerate: (jobs: CategoryJob[]) => void;
  progress: string;
  feedback: string[];
  hintControls?: ReactNode;
};
export default function ManualGenerationPanel({ brief, categories, songs, busy, onBrief, onCategories, onSuggest, onGenerate, onLibrary, progress, feedback, hintControls }: Props) {
  const [suggestions, setSuggestions] = useState<CategorySuggestion[]>([]);
  const [suggestionCount, setSuggestionCount] = useState(6);
  const [suggestionNote, setSuggestionNote] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBrief, setDraftBrief] = useState('');
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState('');
  const validBrief = brief.trim().length >= 5 && brief.trim().length <= 500;
  const selectedCategories = categories.filter(c => selected.includes(musicKey(c.title)));
  const jobs = selectedCategories.map(category => ({
    category,
    count: Math.max(0, categoryTarget(category, songs) - countCategory(songs, category.title)),
    points: category.points ?? 10,
  })).filter(job => job.count > 0);
  const requested = jobs.reduce((sum, job) => sum + job.count, 0);
  const validCategories = categories.every(category => editableCategorySchema.safeParse(category).success);
  const validJobs = jobs.every(job => Number.isInteger(job.count) && job.count <= 30 && Number.isInteger(job.points) && job.points >= 0 && job.points <= 100000);
  function toggle(title: string, checked: boolean) {
    const key = musicKey(title);
    setSelected(current => checked ? [...new Set([...current, key])] : current.filter(value => value !== key));
  }
  function changeCategory(category: EditableCategory, update: Partial<EditableCategory>) {
    onCategories(categories.map(c => c.title === category.title ? { ...c, ...update } : c));
  }
  function addSuggestion(suggestion: CategorySuggestion) {
    if (categories.some(c => musicKey(c.title) === musicKey(suggestion.title)) || categories.length >= 100) return;
    onCategories([...categories, { ...suggestion, targetCount: 5, points: 10 }]);
    toggle(suggestion.title, true);
    setSuggestions(current => current.filter(c => musicKey(c.title) !== musicKey(suggestion.title)));
  }
  function resetForm() {
    setDraftTitle(''); setDraftBrief(''); setEditingCategory(null); setFieldError('');
  }
  function saveCategory() {
    const parsed = editableCategorySchema.safeParse({ title: draftTitle, musicBrief: draftBrief });
    if (!parsed.success) { setFieldError('Укажите название до 60 символов и описание до 500 символов.'); return; }
    const duplicate = categories.some(c => c.title !== editingCategory && musicKey(c.title) === musicKey(parsed.data.title));
    if (duplicate) { setFieldError('Такая категория уже существует.'); return; }
    if (editingCategory) {
      onCategories(categories.map(c => c.title === editingCategory ? { ...c, ...parsed.data } : c), { from: editingCategory, to: parsed.data.title });
      setSelected(current => current.map(key => key === musicKey(editingCategory) ? musicKey(parsed.data.title) : key));
    } else {
      if (categories.length >= 100) { setFieldError('Можно создать не более 100 категорий.'); return; }
      onCategories([...categories, { ...parsed.data, targetCount: 5, points: 10 }]);
      toggle(parsed.data.title, true);
    }
    resetForm();
  }
  return <section className={`${layoutStyles["ai-box"]} ${styles.panel}`} aria-label="Подбор песен с AI" aria-busy={busy}>
    <p className={layoutStyles.hint}>AI оценивает, насколько легко узнать новые песни. Если оценки нет, используются баллы категории в пределах 10–100.</p>
    <fieldset className={styles.fields} disabled={busy}>
    <h2 className={layoutStyles["ai-heading"]}>✦ Подбор песен с AI</h2>
    <p className={layoutStyles.muted}>Опиши музыку для всей игры, выбери категории и наполни их песнями. Проверенные видео получат подсказки автоматически.</p>
    <label>Общий музыкальный запрос
      <textarea maxLength={500} value={brief} onChange={e => onBrief(e.target.value)} placeholder="Например, знакомые хиты 1990–2010-х для компании 30–50 лет" />
    </label>
    <div className={styles.actions}>
      <label>Сколько вариантов категорий
        <input type="number" inputMode="numeric" min={1} max={10} value={suggestionCount || ''} onChange={e => setSuggestionCount(Number(e.target.value))} />
      </label>
      <button type="button" className="secondary" disabled={busy || !validBrief || !Number.isInteger(suggestionCount) || suggestionCount < 1 || suggestionCount > 10}
        onClick={() => onSuggest(suggestionCount, (values, missing) => { setSuggestions(values); setSuggestionNote(missing ? 'Получено ' + values.length + ' вариантов; не хватило ' + missing + '.' : 'Выбери понравившиеся категории.'); })}>Предложить категории</button>
    </div>
    {suggestionNote && <p className={layoutStyles.hint} role="status">{suggestionNote}</p>}
    {suggestions.length > 0 && <div className={styles.categories}>
      {suggestions.map(suggestion => <article className={styles.category} key={suggestion.title}>
        <strong>{suggestion.title}</strong><p className={layoutStyles.muted}>{suggestion.musicBrief}</p>
        <button type="button" className="secondary" disabled={busy || categories.length >= 100} onClick={() => addSuggestion(suggestion)}>+ Выбрать</button>
      </article>)}
    </div>}
    <h3>Категории игры</h3>
    <p className={layoutStyles.hint}>Отметь категории для наполнения. Количество — целевое число песен; уже добавленные не будут повторно генерироваться.</p>
    {categories.length === 0 && <p className={layoutStyles.muted}>Категорий пока нет. Выбери предложенные или добавь свою.</p>}
    <div className={styles.categories}>
      {categories.map(category => {
        const currentCount = countCategory(songs, category.title);
        const target = categoryTarget(category, songs);
        return <article className={styles.category} key={musicKey(category.title)}>
          <label className={styles.categorySelect}><input type="checkbox" checked={selected.includes(musicKey(category.title))} onChange={e => toggle(category.title, e.target.checked)} /><span><strong>{category.title}</strong><small>{currentCount} песен · добавить {Math.max(0, target - currentCount)}</small></span></label>
          {category.musicBrief && <p className={layoutStyles.muted}>{category.musicBrief}</p>}
          <div className={styles.numbers}>
            <label>Всего песен<input type="number" inputMode="numeric" min={1} max={100} value={target || ''} onChange={e => changeCategory(category, { targetCount: Number(e.target.value) })} /></label>
            <label>Баллы без оценки AI<input type="number" inputMode="numeric" min={0} max={100000} value={category.points ?? 10} onChange={e => changeCategory(category, { points: Number(e.target.value) })} /></label>
          </div>
          <div className={styles.buttons}>
            {onLibrary && <button type="button" className="secondary" disabled={busy} onClick={() => onLibrary(category.title)}>Из каталога</button>}
            <button type="button" className="secondary" onClick={() => { setEditingCategory(category.title); setDraftTitle(category.title); setDraftBrief(category.musicBrief); setFieldError(''); }}>Изменить</button>
            <button type="button" className="secondary" disabled={currentCount > 0} title={currentCount ? 'Сначала перенеси или удали песни категории' : undefined}
              onClick={() => { onCategories(categories.filter(c => c.title !== category.title)); toggle(category.title, false); if (editingCategory === category.title) resetForm(); }}>Удалить</button>
          </div>
        </article>;
      })}
    </div>
    <details className={styles.categoryForm} open={editingCategory !== null ? true : undefined}>
      <summary>{editingCategory ? 'Редактирование категории' : '+ Добавить свою категорию'}</summary>
      <label>Название<input maxLength={60} value={draftTitle} onChange={e => setDraftTitle(e.target.value)} /></label>
      <label>Музыкальное описание<textarea maxLength={500} value={draftBrief} onChange={e => setDraftBrief(e.target.value)} placeholder="Жанр, эпоха, язык или тема" /></label>
      {fieldError && <p className={layoutStyles["field-error"]} role="alert">{fieldError}</p>}
      <div className={styles.buttons}><button type="button" className="secondary" onClick={saveCategory}>{editingCategory ? 'Применить изменения' : 'Добавить категорию'}</button>{editingCategory && <button type="button" className="secondary" onClick={resetForm}>Отмена</button>}</div>
    </details>
    <p className={layoutStyles.hint}>Выбрано категорий: {selectedCategories.length} · новых песен: {requested} · максимум 30 за один запрос к категории и 100 в игре.</p>
    {(!validCategories || !validJobs || songs.length + requested > 100) && <p className={layoutStyles["field-error"]} role="alert">Проверь количество и баллы. Уменьши число новых песен.</p>}
    {hintControls}
    <button type="button" disabled={busy || !validBrief || !jobs.length || !validCategories || !validJobs || songs.length + requested > 100} onClick={() => onGenerate(jobs)}>Подобрать {requested || ''} песен и подсказки</button>
    </fieldset>
    {progress && <p className={styles.progress} role="status" aria-live="polite">{progress}</p>}
    {feedback.length > 0 && <div className={styles.feedback} role="status">{feedback.map((message, index) => <p key={index}>{message}</p>)}</div>}
  </section>;
}
