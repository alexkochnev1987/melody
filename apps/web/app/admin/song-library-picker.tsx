'use client';
import { useEffect, useRef, useState } from 'react';
import type { LibrarySong } from '@/lib/song-library';

export default function SongLibraryPicker({ selected, add }: {
  selected: ReadonlySet<string>;
  add?: (song: LibrarySong) => void;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [year, setYear] = useState('');
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(0);
  const [checking, setChecking] = useState<string>();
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
  async function addSong(song: LibrarySong) {
    if (!add || checking) return;
    setChecking(song.youtubeId); setAddError('');
    try {
      const response = await fetch('/api/song-library', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ youtubeId: song.youtubeId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      add(song);
    } catch (error) {
      setAddError(error instanceof Error ? error.message : 'Не удалось добавить песню.');
    } finally { setChecking(undefined); }
  }
  const current = result?.filter === filter ? result : undefined;
  return <>
    <button type="button" className="secondary" onClick={() => { setResult(undefined); setPage(0); setAddError(''); setOpen(true); }}>{add ? '+ Из каталога' : 'Каталог песен'}</button>
    {open && <dialog ref={dialog} className="panel" style={{ maxWidth: 'min(94vw, 42rem)', maxHeight: '85dvh', margin: 'auto', overflow: 'auto' }}
      aria-labelledby="song-library-title" onClose={() => setOpen(false)} onCancel={event => { if (checking) event.preventDefault(); }}>
      <h2 id="song-library-title">Каталог песен</h2>
      <p className="muted">{add ? 'Выбранная песня добавится в подборку. Из неё можно создать комнату.' : 'Чтобы добавить песню в комнату, открой редактор подборки и выбери «Из каталога».'}</p>
      <label>Песня, исполнитель, жанр или язык<input autoFocus maxLength={120} value={term} onChange={event => { setTerm(event.target.value); setPage(0); }} /></label>
      <label>Год<input type="number" min={1900} max={2100} value={year} onChange={event => { setYear(event.target.value); setPage(0); }} /></label>
      <button type="button" className="secondary" aria-pressed={mine} onClick={() => { setMine(!mine); setPage(0); }}>{mine ? 'Мои песни ✓' : 'Только мои песни'}</button>
      {!current && <p role="status">Ищем песни…</p>}
      {addError && <p role="alert">{addError}</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {current && !current.error && !current.songs.length && <p className="muted">Пока ничего не найдено. Каталог пополняется при сохранении подборок с проверенными видео.</p>}
      {current?.songs.map(song => <article key={song.youtubeId} style={{ marginBlock: '0.75rem' }}>
        <strong>{song.title}</strong> · {song.artist}
        <p className="muted">{[song.metadata.year,song.metadata.language,...(song.metadata.genres ?? [])].filter(Boolean).join(' · ')}</p>
        {add && <button className="secondary" type="button" disabled={Boolean(checking) || selected.has(song.youtubeId)} onClick={() => addSong(song)}>{checking === song.youtubeId ? 'Проверяем…' : selected.has(song.youtubeId) ? 'Уже в подборке' : 'Добавить'}</button>}
      </article>)}
      <div className="editor-actions">
        {page > 0 && <button type="button" className="secondary" onClick={() => setPage(Math.max(0,page-20))}>Назад</button>}
        {current?.nextOffset != null && page < 5000 && <button type="button" className="secondary" onClick={() => setPage(current.nextOffset!)}>Дальше</button>}
        <button type="button" disabled={Boolean(checking)} onClick={() => dialog.current?.close()}>Готово</button>
      </div>
    </dialog>}
  </>;
}
