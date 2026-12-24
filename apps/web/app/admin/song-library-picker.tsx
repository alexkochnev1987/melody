'use client';
import { useEffect, useRef, useState } from 'react';
import { categoryNameSchema, musicKey } from '@/lib/ai-game/categories';
import type { EditableCategory } from '@/lib/ai-game/game-metadata';
import type { LibrarySong } from '@/lib/song-library';
import type { SongUsageGame } from '@/lib/song-usage';

export default function SongLibraryPicker({ selected, add, categories = [], remaining = 100, preset, onBuild, disabled, gameUsage }: {
  selected: ReadonlySet<string>;
  add?: (songs: LibrarySong[], category: string) => void;
  categories?: EditableCategory[];
  remaining?: number;
  preset?: { category: string };
  onBuild?: () => void;
  disabled?: boolean;
  gameUsage: ReadonlyMap<string, readonly SongUsageGame[]>;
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
  const [categoryOpen, setCategoryOpen] = useState(false);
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
      if (/^(19[0-9]{2}|20[0-9]{2}|2100)$/.test(year)) params.set('year', year);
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
    setCategory(preset?.category ?? 'Разное'); setNewCategory(''); setCategoryOpen(false); setOpen(true);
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
    {open && <dialog ref={dialog} className="song-library-dialog"
      aria-labelledby="song-library-title" onClose={() => setOpen(false)} onCancel={event => { if (checking) event.preventDefault(); }}>
      <div className="song-library-header">
        <h2 id="song-library-title" tabIndex={-1} autoFocus>Каталог песен</h2>
        <button type="button" className="secondary" aria-label="Закрыть каталог" disabled={checking} onClick={() => dialog.current?.close()}>×</button>
      </div>
      <div className="song-library-body">
      <label className="song-library-search">Поиск песен<input type="search" placeholder="Название или исполнитель" maxLength={120} value={term} onChange={event => { setTerm(event.target.value); setPage(0); }} /></label>
      <div className="song-library-filters">
        <button type="button" className="secondary" aria-pressed={!mine} onClick={() => { setMine(false); setPage(0); }}>Все песни</button>
        <button type="button" className="secondary" aria-pressed={mine} onClick={() => { setMine(true); setPage(0); }}>Мои песни</button>
        <label>Год<input type="text" inputMode="numeric" placeholder="Любой" maxLength={4} value={year} onChange={event => { setYear(event.target.value.replace(/[^0-9]/g, '')); setPage(0); }} /></label>
      </div>
      {add && <div className="song-library-category">
        <button type="button" className="secondary" disabled={checking} aria-expanded={categoryOpen} onClick={() => setCategoryOpen(!categoryOpen)}>
          <span>Категория: {category === '__new' ? newCategory || 'Новая' : category}</span><span aria-hidden="true">⌄</span>
        </button>
        {categoryOpen && <div role="group" aria-label="Добавить в категорию" className="song-library-category-list">
          {[...new Set(['Разное', ...categories.map(c => c.title)])].map(title =>
            <button type="button" className="secondary" key={title} aria-pressed={category === title} onClick={() => { setCategory(title); setCategoryOpen(false); }}>{title}</button>)}
          <button type="button" className="secondary" onClick={() => { setCategory('__new'); setCategoryOpen(false); }}>Новая категория…</button>
        </div>}
        {category === '__new' && <label>Название категории<input maxLength={60} value={newCategory} disabled={checking} onChange={event => setNewCategory(event.target.value)} /></label>}
      </div>}
      {notice && <p role="status">{notice}</p>}
      {!current && <p role="status">Ищем песни…</p>}
      {addError && <p role="alert">{addError}</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {current && !current.error && !current.songs.length && <p className="muted">{term || year.length === 4 ? 'По этому запросу песен нет. Попробуй изменить фильтры.' : mine ? 'Пока нет твоих песен, добавленных в каталог.' : 'Общий каталог пока пуст. Песни появятся после проверки сохранённых подборок.'}</p>}
      {current?.songs.map(song => <article className="song-library-row" key={song.youtubeId}>
        <div className="song-library-track">
        <strong>{song.title}</strong><span>{song.artist}</span>
        <p className="muted">{[song.metadata.year,song.metadata.language,...(song.metadata.genres ?? [])].filter(Boolean).join(' · ')}</p>
        <GameUsage games={gameUsage.get(song.youtubeId)} />
        </div>
        {add && <button className="secondary" type="button" aria-pressed={picked.has(song.youtubeId)}
          disabled={checking || selected.has(song.youtubeId) || (!picked.has(song.youtubeId) && picked.size >= remaining)}
          onClick={() => setPicked(current => {
            const next = new Map(current);
            if (next.has(song.youtubeId)) next.delete(song.youtubeId); else if (next.size < remaining) next.set(song.youtubeId,song);
            return next;
          })}>{selected.has(song.youtubeId) ? 'Уже в подборке' : picked.has(song.youtubeId) ? 'Выбрано' : 'Выбрать'}</button>}
      </article>)}
      </div>
      <div className="song-library-footer">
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

function GameUsage({ games }: { games?: readonly SongUsageGame[] }) {
  if (!games?.length) return <p className="song-library-usage">В моих играх: пока нет</p>;
  if (games.length <= 2) {
    return <p className="song-library-usage">В моих играх: {games.map(game => game.title).join(' · ')}</p>;
  }
  return <details className="song-library-usage">
    <summary>В моих играх ({games.length})</summary>
    <ul>{games.map(game => <li key={game.id}>{game.title}</li>)}</ul>
  </details>;
}
