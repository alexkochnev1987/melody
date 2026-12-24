'use client';
import { useEffect, useRef, useState } from 'react';
import { categoryNameSchema, musicKey } from '@/lib/ai-game/categories';
import type { EditableCategory } from '@/lib/ai-game/game-metadata';
import type { LibrarySong } from '@/lib/song-library';

export default function SongLibraryPicker({ selected, add, categories = [], remaining = 100, preset, onBuild, disabled }: {
  selected: ReadonlySet<string>;
  add?: (songs: LibrarySong[], category: string) => void;
  categories?: EditableCategory[];
  remaining?: number;
  preset?: { category: string };
  onBuild?: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(Boolean(preset));
  const [term, setTerm] = useState('');
  const [year, setYear] = useState('');
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(0);
  const [checking, setChecking] = useState(false);
  const [picked, setPicked] = useState<Map<string,LibrarySong>>(new Map());
  const [category, setCategory] = useState(preset?.category ?? 'Разное');
  const [newCategory, setNewCategory] = useState('');
  const [notice, setNotice] = useState('');
  const [addError, setAddError] = useState('');
  const filter = JSON.stringify([term.trim(),year,mine,page]);
  const [result, setResult] = useState<{ filter: string; songs: LibrarySong[]; nextOffset: number | null; error?: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q: term.trim(), mine: mine ? '1' : '0', offset: String(page) });
      if (year) params.set('year', year);
      try {
        const response = await fetch('/api/song-library?' + params, { signal: controller.signal, cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'Не удалось загрузить каталог.');
        if (!controller.signal.aborted) setResult({ ...data, filter });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ filter, songs: [], nextOffset: null, error: error instanceof Error ? error.message : 'Не удалось загрузить каталог.' });
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, term, year, mine, page, filter]);
  function openPicker() {
    setPicked(new Map()); setNotice(''); setAddError(''); setResult(undefined); setPage(0);
    setCategory(preset?.category ?? 'Разное'); setNewCategory(''); setOpen(true);
  }
  async function addSongs() {
    if (!add || checking || !picked.size || picked.size > remaining) return;
    const parsed = categoryNameSchema.safeParse(category === '__new' ? newCategory : category);
    if (!parsed.success) { setAddError('Введи название категории.'); return; }
    const group = categories.find(c => musicKey(c.title) === musicKey(parsed.data))?.title ?? parsed.data;
    setChecking(true); setAddError(''); setNotice('');
    try {
      const songs = [...picked.values()];
      const response = await fetch('/api/song-library', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ youtubeIds: songs.map(song => song.youtubeId) }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await response.json() as { verified: string[]; unavailable: string[]; retry: string[]; error?: string };
      if (!response.ok) throw new Error(data.error);
      const accepted = new Set(data.verified);
      const unavailable = new Set(data.unavailable);
      const wait = new Set(data.retry);
      const verified = songs.filter(song => accepted.has(song.youtubeId));
      if (verified.length) add(verified, group);
      setPicked(new Map(songs.filter(song => wait.has(song.youtubeId)).map(song => [song.youtubeId, song])));
      const status = [
        verified.length ? 'Добавлено: ' + verified.length + ' · ' + group : '',
        unavailable.size ? 'Недоступны: ' + songs.filter(song => unavailable.has(song.youtubeId)).map(song => song.title).join(', ') : '',
        wait.size ? 'Не удалось проверить ' + wait.size + '. Они остались выбраны: попробуй ещё раз.' : '',
      ].filter(Boolean);
      setNotice(status.join(' · '));
    } catch (error) {
      setAddError(error instanceof Error ? error.message : 'Не удалось добавить песни.');
    } finally { setChecking(false); }
  }
  const current = result?.filter === filter ? result : undefined;
  return <>
    <button type="button" className="secondary" disabled={disabled} onClick={openPicker}>{add ? '+ Из каталога' : 'Каталог песен'}</button>
    {open && <dialog ref={dialog} className="panel" style={{ maxWidth: 'min(94vw, 42rem)', maxHeight: '85dvh', margin: 'auto', overflow: 'auto' }}
      aria-labelledby="song-library-title" onClose={() => setOpen(false)} onCancel={event => { if (checking) event.preventDefault(); }}>
      <h2 id="song-library-title">Каталог песен</h2>
      <p className="muted">{add ? 'Выбранные песни добавятся в подборку. Из неё можно создать комнату.' : 'Чтобы добавить песню в комнату, открой редактор подборки и выбери «Из каталога».'}</p>
      <label>Песня, исполнитель, жанр или язык<input autoFocus maxLength={120} value={term} onChange={event => { setTerm(event.target.value); setPage(0); }} /></label>
      <label>Год<input type="number" min={1900} max={2100} value={year} onChange={event => { setYear(event.target.value); setPage(0); }} /></label>
      <button type="button" className="secondary" aria-pressed={mine} onClick={() => { setMine(!mine); setPage(0); }}>{mine ? 'Мои песни ✓' : 'Только мои песни'}</button>
      {add && <><label>Добавить в категорию<select disabled={checking} value={category} onChange={event => setCategory(event.target.value)}>
        {[...new Set(['Разное', ...categories.map(c => c.title), category].filter(value => value !== '__new'))].map(title => <option key={title}>{title}</option>)}
        <option value="__new">Новая категория…</option>
      </select></label>
      {category === '__new' && <label>Название категории<input maxLength={60} value={newCategory} disabled={checking} onChange={event => setNewCategory(event.target.value)} /></label>}</>}
      {notice && <p role="status">{notice}</p>}
      {!current && <p role="status">Ищем песни…</p>}
      {addError && <p role="alert">{addError}</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {current && !current.error && !current.songs.length && <p className="muted">Пока ничего не найдено. Каталог пополняется при сохранении подборок с проверенными видео.</p>}
      {current?.songs.map(song => <article key={song.youtubeId} style={{ marginBlock: '0.75rem' }}>
        <strong>{song.title}</strong> · {song.artist}
        <p className="muted">{[song.metadata.year,song.metadata.language,...(song.metadata.genres ?? [])].filter(Boolean).join(' · ')}</p>
        {add && <button className="secondary" type="button" aria-pressed={picked.has(song.youtubeId)}
          disabled={checking || selected.has(song.youtubeId) || (!picked.has(song.youtubeId) && picked.size >= remaining)}
          onClick={() => setPicked(current => {
            const next = new Map(current);
            if (next.has(song.youtubeId)) next.delete(song.youtubeId); else if (next.size < remaining) next.set(song.youtubeId,song);
            return next;
          })}>{selected.has(song.youtubeId) ? 'Уже в подборке' : picked.has(song.youtubeId) ? 'Выбрано' : 'Выбрать'}</button>}
      </article>)}
      <div className="editor-actions">
        {page > 0 && <button type="button" className="secondary" onClick={() => setPage(Math.max(0,page-20))}>Назад</button>}
        {current?.nextOffset != null && page < 5000 && <button type="button" className="secondary" onClick={() => setPage(current.nextOffset!)}>Дальше</button>}
        {onBuild && <button type="button" onClick={onBuild}>Собрать игру</button>}
        {add && <button type="button" disabled={checking || !picked.size || picked.size > remaining} onClick={addSongs}>
          {checking ? 'Проверяем…' : 'Добавить выбранные (' + picked.size + ')'}
        </button>}
        <button type="button" disabled={Boolean(checking)} onClick={() => dialog.current?.close()}>Готово</button>
      </div>
    </dialog>}
  </>;
}
