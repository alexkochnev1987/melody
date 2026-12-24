'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { categoryNameSchema, musicKey } from '@/lib/ai-game/categories';
import type { EditableCategory } from '@/lib/ai-game/game-metadata';
import type { LibraryCursor, LibrarySong } from '@/lib/song-library';
import type { SongUsageGame } from '@/lib/song-usage';
import { Button, Input, Select } from '../components/ui/controls';
import { Dialog } from '../components/ui/dialog';
import styles from './song-library-picker.module.css';
import layoutStyles from '../components/ui/layout.module.css';

type SearchRequest = { after: LibraryCursor | null };
type SearchResult = { request: SearchRequest; songs: LibrarySong[]; nextCursor: LibraryCursor | null; error?: string };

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
  const [categoryFilter, setCategoryFilter] = useState('');
  const [request, setRequest] = useState<SearchRequest>({ after: null });
  const [categoryOptions, setCategoryOptions] = useState<{ mine: boolean; categories: string[]; error?: string }>();
  const [checking, setChecking] = useState(false);
  const [picked, setPicked] = useState<Map<string,LibrarySong>>(new Map());
  const [category, setCategory] = useState(preset?.category ?? 'Разное');
  const [newCategory, setNewCategory] = useState('');
  const [notice, setNotice] = useState('');
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [addError, setAddError] = useState('');
  const [result, setResult] = useState<SearchResult>();
  const titleId = useId();
  const body = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const loading = result?.request !== request;
  const nextCursor = !loading && !result?.error ? result?.nextCursor : null;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    async function loadCategories() {
      try {
        const response = await fetch('/api/song-library/categories?mine=' + (mine ? '1' : '0'), { signal: controller.signal, cache: 'no-store' });
        const data = await response.json() as { categories: string[]; error?: string };
        if (!response.ok) throw new Error(data.error);
        if (!controller.signal.aborted) setCategoryOptions({ mine, categories: data.categories });
      } catch {
        if (!controller.signal.aborted) setCategoryOptions({ mine, categories: [], error: 'Не удалось загрузить категории.' });
      }
    }
    void loadCategories();
    return () => controller.abort();
  }, [open, mine]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q: term.trim(), mine: mine ? '1' : '0' });
      if (/^(19[0-9]{2}|20[0-9]{2}|2100)$/.test(year)) params.set('year', year);
      if (categoryFilter) params.set('category', categoryFilter);
      if (request.after) params.set('after', JSON.stringify(request.after));
      try {
        const response = await fetch('/api/song-library?' + params, { signal: controller.signal, cache: 'no-store' });
        const data = await response.json() as { songs: LibrarySong[]; nextCursor: LibraryCursor | null; error?: string };
        if (!response.ok) throw new Error(data.error ?? 'Не удалось загрузить каталог.');
        if (controller.signal.aborted) return;
        setResult(previous => {
          const existing = request.after ? previous?.songs ?? [] : [];
          const ids = new Set(existing.map(song => song.youtubeId));
          return { request, songs: [...existing, ...data.songs.filter(song => !ids.has(song.youtubeId))], nextCursor: data.nextCursor };
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setResult(previous => ({
          request, songs: request.after ? previous?.songs ?? [] : [], nextCursor: null,
          error: error instanceof Error ? error.message : 'Не удалось загрузить каталог.',
        }));
      }
    }, request.after ? 0 : 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, term, year, mine, categoryFilter, request]);
  useEffect(() => {
    if (!open || !nextCursor || !body.current || !sentinel.current) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      setRequest(current => current === request ? { after: nextCursor } : current);
    }, { root: body.current, rootMargin: '0px 0px 160px' });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [open, nextCursor, request]);
  function restartSearch() {
    if (body.current) body.current.scrollTop = 0;
    setRequest({ after: null });
  }
  function switchScope(value: boolean) {
    if (value === mine) return;
    setMine(value);
    setCategoryFilter('');
    setCategoryOptions(undefined);
    restartSearch();
  }
  function openPicker() {
    setPicked(new Map()); setNotice(''); setAddError(''); setResult(undefined); setCategoryOptions(undefined);
    setCategoryFilter('');
    restartSearch();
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
  const visibleCategories = categoryOptions?.mine === mine ? categoryOptions : undefined;
  return (
    <>
      <Button variant="secondary" disabled={disabled} onClick={openPicker}>
        {add ? '+ Из каталога' : 'Каталог песен'}
      </Button>
      <Dialog
        open={open}
        className={styles.dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onCancel={event => { if (checking) event.preventDefault(); }}
      >
        <div className={styles.header}>
          <h2 id={titleId} tabIndex={-1} autoFocus>Каталог песен</h2>
          <Button variant="secondary" aria-label="Закрыть каталог" disabled={checking} onClick={() => setOpen(false)}>
            ×
          </Button>
        </div>

        <div className={styles.body} ref={body} role="region" aria-label="Результаты поиска песен" tabIndex={0}>
          <label>
            Поиск песен
            <Input
              density="compact"
              type="search"
              placeholder="Название или исполнитель"
              maxLength={120}
              value={term}
              onChange={event => { setTerm(event.target.value); restartSearch(); }}
            />
          </label>
          <div className={styles.filters}>
            <Button variant="secondary" aria-pressed={!mine} onClick={() => switchScope(false)}>Все песни</Button>
            <Button variant="secondary" aria-pressed={mine} onClick={() => switchScope(true)}>Мои песни</Button>
            <label>
              Год
              <Input
                density="compact"
                type="text"
                inputMode="numeric"
                placeholder="Любой"
                maxLength={4}
                value={year}
                onChange={event => { setYear(event.target.value.replace(/[^0-9]/g, '')); restartSearch(); }}
              />
            </label>
          </div>
          <label className={styles.categoryFilter}>
            Категория каталога
            <Select
              density="compact"
              value={categoryFilter}
              disabled={!visibleCategories?.categories.length}
              onChange={event => { setCategoryFilter(event.target.value); restartSearch(); }}
            >
              <option value="">{visibleCategories ? 'Все категории' : 'Загружаем категории…'}</option>
              {visibleCategories?.categories.map(option => <option key={option} value={option}>{option}</option>)}
            </Select>
          </label>
          {visibleCategories?.error && <p role="status">{visibleCategories.error}</p>}

          {add && (
            <div className={styles.destination}>
              <Button variant="secondary" disabled={checking} aria-expanded={categoryOpen} onClick={() => setCategoryOpen(!categoryOpen)}>
                <span>Категория: {category === '__new' ? newCategory || 'Новая' : category}</span>
                <span aria-hidden="true">⌄</span>
              </Button>
              {categoryOpen && (
                <div role="group" aria-label="Добавить в категорию" className={styles.destinationList}>
                  {[...new Set(['Разное', ...categories.map(c => c.title)])].map(title => (
                    <Button
                      variant="secondary"
                      key={title}
                      aria-pressed={category === title}
                      onClick={() => { setCategory(title); setCategoryOpen(false); }}
                    >
                      {title}
                    </Button>
                  ))}
                  <Button variant="secondary" onClick={() => { setCategory('__new'); setCategoryOpen(false); }}>
                    Новая категория…
                  </Button>
                </div>
              )}
              {category === '__new' && (
                <label>
                  Название категории
                  <Input density="compact" maxLength={60} value={newCategory} disabled={checking} onChange={event => setNewCategory(event.target.value)} />
                </label>
              )}
            </div>
          )}

          {notice && <p role="status">{notice}</p>}
          {loading && !request.after && <p role="status">Ищем песни…</p>}
          {addError && <p role="alert">{addError}</p>}
          {!loading && result && !result.error && !result.songs.length && (
            <p className={layoutStyles.muted}>
              {term || year.length === 4 || categoryFilter
                ? 'По этому запросу песен нет. Попробуй изменить фильтры.'
                : mine
                  ? 'Пока нет твоих песен, добавленных в каталог.'
                  : 'Общий каталог пока пуст. Песни появятся после проверки сохранённых подборок.'}
            </p>
          )}
          {result?.songs.map(song => (
            <article className={styles.row} key={song.youtubeId}>
              <div className={styles.track}>
                <strong>{song.title}</strong>
                <span>{song.artist}</span>
                <p className={layoutStyles.muted}>{[song.metadata.year,song.metadata.language,...(song.metadata.genres ?? [])].filter(Boolean).join(' · ')}</p>
                <GameUsage games={gameUsage.get(song.youtubeId)} />
              </div>
              {add && (
                <Button
                  variant="secondary"
                  aria-pressed={picked.has(song.youtubeId)}
                  disabled={checking || (loading && !request.after) || selected.has(song.youtubeId) || (!picked.has(song.youtubeId) && picked.size >= remaining)}
                  onClick={() => setPicked(current => {
                    const next = new Map(current);
                    if (next.has(song.youtubeId)) next.delete(song.youtubeId);
                    else if (next.size < remaining) next.set(song.youtubeId, song);
                    return next;
                  })}
                >
                  {selected.has(song.youtubeId) ? 'Уже в подборке' : picked.has(song.youtubeId) ? 'Выбрано' : 'Выбрать'}
                </Button>
              )}
            </article>
          ))}
          {loading && request.after && <p role="status">Загружаем ещё песни…</p>}
          {!loading && result?.error && (
            <div>
              <p role="alert">{result.error}</p>
              <Button variant="secondary" onClick={() => setRequest({ after: request.after })}>Повторить загрузку</Button>
            </div>
          )}
          {nextCursor && <div className={styles.sentinel} ref={sentinel} aria-hidden="true" />}
        </div>

        <div className={styles.footer}>
          {onBuild && <Button onClick={onBuild}>Собрать игру</Button>}
          {add && (
            <Button disabled={checking || !picked.size || picked.size > remaining} onClick={addSongs}>
              {checking ? 'Проверяем…' : 'Добавить выбранные (' + picked.size + ')'}
            </Button>
          )}
          <Button disabled={checking} onClick={() => setOpen(false)}>Готово</Button>
        </div>
      </Dialog>
    </>
  );
}

function GameUsage({ games }: { games?: readonly SongUsageGame[] }) {
  if (!games?.length) return <p className={styles.usage}>В моих играх: пока нет</p>;
  if (games.length <= 2) {
    return <p className={styles.usage}>В моих играх: {games.map(game => game.title).join(' · ')}</p>;
  }
  return <details className={styles.usage}>
    <summary>В моих играх ({games.length})</summary>
    <ul>{games.map(game => <li key={game.id}>{game.title}</li>)}</ul>
  </details>;
}
