'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ALL_HINTS, canStartHintTask, songHintKey, type HintOperation, type HintTasks } from '@/lib/hint-activity';
import type { HumorStyle } from '@/lib/humor-style';
import { discardGeneratedHint } from '@/lib/hint-source';
import HintSourceLink from '../components/hint-source-link';
import { ErrorToast } from '../components/toast-provider';
import { requestHints, type HintResult } from '@/lib/hint-stream';
import { mergeCategories, type EditableCategory } from '@/lib/ai-game/game-metadata';
import { musicKey, type CategorySuggestion } from '@/lib/ai-game/categories';
import { runManualGeneration, type CategoryJob, type EditorTrack } from '@/lib/ai-game/manual-generation';
import SongLibraryPicker from './song-library-picker';
import { indexSongUsage } from '@/lib/song-usage';
import ManualGenerationPanel from './manual-generation-panel';
import generationStyles from './manual-generation-panel.module.css';
import { authClient } from '@/lib/auth-client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import styles from './page.module.css';
import layoutStyles from '../components/ui/layout.module.css';
import hintStyles from '../components/ui/hint-editor.module.css';

type Track = EditorTrack;
type HistoricGame = { id: string; status: string; startedAt: string | null; endedAt: string | null; startingPoints?: number; bids?: { playerId: string; points: number; seconds: number; songId: string }[]; roundsPlayed: number; totalRounds: number; players: { id: string; name: string; score: number }[]; scoreEvents: { id: string; playerId: string; delta: number; songId: string; reason: string }[] };
type GameSet = { id: string; owner_id: string | null; title: string; description: string; songs: Track[]; music_brief?: string; categories?: EditableCategory[]; starting_points?: number };
type Viewer = { id: string; name: string; email: string };
type Catalog = { games: GameSet[]; user: Viewer | null; googleConfigured: boolean; aiWizardEnabled?: boolean; songLibraryEnabled?: boolean };

const blankSong = (): Track => ({ title: '', artist: '', youtubeId: '', points: 10, startSeconds: 0, category: 'Разное', hints: [], introHint: '' });
const emptyGame = (): GameSet => ({ id: '', owner_id: '', title: '', description: '', songs: [], music_brief: '', categories: [], starting_points: 300 });
const humorModes: { id: HumorStyle; title: string; example: string }[] = [
  { id: 'conversational', title: 'Как друг', example: 'Живая фраза, словно за столом с друзьями' },
  { id: 'ironic', title: 'С иронией', example: 'Лёгкая самоирония, без злости' },
  { id: 'absurd', title: 'Немного абсурда', example: 'Смешной неожиданный поворот' },
  { id: 'warm', title: 'Добрый юмор', example: 'Просто, понятно и без колкостей' },
];
type HintFeedback = { text: string; error: boolean };
async function post(body: unknown) {
  const res = await fetch('/api/sets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Не удалось выполнить действие');
  return data;
}

export default function Admin() {
  const router = useRouter();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const gameUsage = useMemo(() => indexSongUsage(catalog?.games ?? [], catalog?.user?.id), [catalog]);
  const [editing, setEditing] = useState<GameSet | null>(null);
  const [libraryLaunch, setLibraryLaunch] = useState<{ category: string; key: number }>();
  const [preview, setPreview] = useState<Track | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const startRequestRef = useRef<{ fingerprint: string; id: string } | null>(null);
  const [generationProgress, setGenerationProgress] = useState('');
  const [generationFeedback, setGenerationFeedback] = useState<string[]>([]);
  const [startingPoints, setStartingPoints] = useState(300);
  const [history, setHistory] = useState<HistoricGame[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [historyOwner, setHistoryOwner] = useState<string | null>(null);
  const [historyNext, setHistoryNext] = useState<number | null>(null);
  const [humorStyle, setHumorStyle] = useState<HumorStyle>('conversational');
  const [humorBrief, setHumorBrief] = useState('');
  const [hintTasks, setHintTasks] = useState<HintTasks>({});
  const hintTasksRef = useRef<Record<string, HintOperation>>({});
  const [hintFeedback, setHintFeedback] = useState<Record<string, HintFeedback>>({});
  const anyHintBusy = Object.keys(hintTasks).length > 0;
  const hintGenerationBusy = Object.values(hintTasks).includes('generate');
  const refresh = useCallback(async () => {
    const res = await fetch('/api/sets', { cache: 'no-store' });
    if (!res.ok) throw new Error('Не удалось загрузить игры');
    setCatalog(await res.json());
  }, []);
  useEffect(() => { fetch('/api/sets', { cache: 'no-store' }).then(res => { if (!res.ok) throw new Error('Не удалось загрузить игры'); return res.json(); }).then(setCatalog).catch(e => setError(e.message)); }, []);
  useEffect(() => {
    const owner = catalog?.user?.id;
    if (!owner) return;
    let active = true;
    fetch('/api/history', { cache: 'no-store' })
      .then(async res => { const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Не удалось загрузить историю'); return data; })
      .then(data => { if (active) { setHistory(data.games); setHistoryNext(data.nextOffset); setHistoryOwner(owner); setHistoryError(''); } })
      .catch(err => { if (active) { setHistory([]); setHistoryNext(null); setHistoryOwner(owner); setHistoryError(err instanceof Error ? err.message : 'Ошибка истории'); } });
    return () => { active = false; };
  }, [catalog?.user?.id]);

  async function perform(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError('');
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function login() {
    if (!catalog?.googleConfigured) { setError('Вход через Google пока не настроен: добавьте GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET в apps/web/.env.'); return; }
    const callbackURL = window.location.hash === '#my-rooms' ? '/admin#my-rooms' : '/admin';
    const result = await authClient.signIn.social({ provider: 'google', callbackURL });
    if (result.error) setError(result.error.message || 'Не удалось войти');
  }
  async function save() {
    if (!editing) return;
    const snapshot = { ...editing, categories: mergeCategories(editing.categories ?? [], editing.songs), starting_points: startingPoints };
    await perform(async () => { const result = await post({ action: 'save', ...snapshot, id: snapshot.id || undefined }); setEditing({ ...snapshot, id: result.id, owner_id: catalog?.user?.id ?? '' }); await refresh(); });
  }
  async function copy(id: string) {
    await perform(async () => { const result = await post({ action: 'copy', id }); const res = await fetch('/api/sets', { cache: 'no-store' }); const data: Catalog = await res.json(); setCatalog(data); const game = data.games.find(g => g.id === result.id); if (game) openEditing(game); });
  }
  async function start(id: string) {
    await perform(async () => { const result = await post({ action: 'start', id, startingPoints }); localStorage.setItem('melody-session', JSON.stringify({ ...result, role: 'host' })); router.push('/?room=' + encodeURIComponent(result.room)); });
  }
  async function startEdited() {
    if (!editing || !editing.songs.length || editing.owner_id === null) return;
    const snapshot = { ...editing, id: editing.id || undefined, categories: mergeCategories(editing.categories ?? [], editing.songs), starting_points: startingPoints, startingPoints };
    const fingerprint = JSON.stringify(snapshot);
    if (startRequestRef.current?.fingerprint !== fingerprint) startRequestRef.current = { fingerprint, id: crypto.randomUUID() };
    const requestId = startRequestRef.current.id;
    await perform(async () => {
      const result = await post({ action: 'saveAndStart', ...snapshot, requestId });
      localStorage.setItem('melody-session', JSON.stringify({ ...result, role: 'host' }));
      router.push('/?room=' + encodeURIComponent(result.room));
    });
  }
  async function postAI<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || 'Не удалось выполнить AI-запрос.');
    return data as T;
  }
  async function suggestCategories(count: number, onResult: (suggestions: CategorySuggestion[], missing: number) => void) {
    if (!editing || anyHintBusy) return;
    const snapshot = editing;
    await perform(async () => {
      setGenerationFeedback([]);
      setGenerationProgress('Подбираем категории…');
      try {
        const result = await postAI<{ categories: CategorySuggestion[]; missing: number }>('/api/categories', {
          musicBrief: snapshot.music_brief ?? '', count, existingCategories: mergeCategories(snapshot.categories ?? [], snapshot.songs).map(category => category.title),
        });
        onResult(result.categories, result.missing);
      } finally { setGenerationProgress(''); }
    });
  }
  async function generateCategories(jobs: CategoryJob[]) {
    if (!editing || anyHintBusy || !jobs.length) return;
    const snapshot = editing;
    const workflowId = crypto.randomUUID();
    await perform(async () => {
      setGenerationFeedback([]);
      // Persist target values in the editor even when no songs are found.
      setEditing(current => current ? { ...current, categories: mergeCategories(current.categories ?? [], current.songs).map(category => {
        const job = jobs.find(item => musicKey(item.category.title) === musicKey(category.title));
        return job ? { ...category, targetCount: category.targetCount ?? Math.min(100, snapshot.songs.filter(song => musicKey(song.category || 'Разное') === musicKey(category.title)).length + job.count), points: job.points } : category;
      }) } : current);
      try {
        const summary = await runManualGeneration({
          prompt: snapshot.music_brief ?? '', existing: snapshot.songs, jobs, style: humorStyle, humorBrief: humorBrief.trim(), workflowId,
        }, {
          search: input => postAI('/api/generate', input),
          hints: requestHints,
          finish: async id => { await postAI('/api/generation-session', { workflowId: id }); },
        }, {
          onSongs: songs => setEditing(current => current && current.id === snapshot.id ? { ...current, songs: [...current.songs, ...songs] } : current),
          onHints: updates => setEditing(current => {
            if (!current || current.id !== snapshot.id) return current;
            const byIndex = new Map(updates.map(update => [update.index, update]));
            return { ...current, songs: current.songs.map((song, index) => {
              const update = byIndex.get(index);
              if (!update || song.title !== update.track.title || song.artist !== update.track.artist || song.category !== update.track.category || song.youtubeId !== update.track.youtubeId) return song;
              return { ...song, hints: update.hints, hintSourceUrl: update.sourceUrl, introHint: song.introHint?.trim() || update.hints[0] };
            }) };
          }),
          onProgress: setGenerationProgress,
        });
        setGenerationFeedback([
          'Добавлено ' + summary.added + ' из ' + summary.requested + ' песен. Готовых подсказок: ' + summary.hintsReady + '.',
          ...(summary.missingVideos ? ['Не найдено проверенных видео: ' + summary.missingVideos + '. Найди их вручную перед сохранением.'] : []),
          ...summary.errors,
          'Проверь песни и сохрани игру.',
        ]);
      } finally { setGenerationProgress(''); }
    });
  }
  function updateCategories(categories: EditableCategory[], rename?: { from: string; to: string }) {
    setEditing(current => current ? { ...current, categories, songs: rename ? current.songs.map(song => musicKey(song.category || 'Разное') === musicKey(rename.from) ? { ...song, category: rename.to } : song) : current.songs } : current);
  }
  /**
   * Ref synchronously reserves the operation before React re-renders:
   * simultaneous clicks cannot start the same request twice.
   * Other song cards remain interactive; a bulk job is exclusive.
   */
  async function runHintTask(key: string, operation: HintOperation, work: () => Promise<string>) {
    if (busyRef.current || !canStartHintTask(hintTasksRef.current, key) || (operation === 'generate' && Object.values(hintTasksRef.current).includes('generate'))) return;
    const started = { ...hintTasksRef.current, [key]: operation };
    hintTasksRef.current = started;
    setHintTasks(started);
    setHintFeedback(old => ({ ...old, [key]: { text: '', error: false } }));
    try {
      const message = await work();
      setHintFeedback(old => ({ ...old, [key]: { text: message, error: false } }));
    } catch (e) {
      setHintFeedback(old => ({ ...old, [key]: {
        text: e instanceof Error ? e.message : 'Не удалось выполнить действие',
        error: true,
      } }));
    } finally {
      const next = { ...hintTasksRef.current };
      delete next[key];
      hintTasksRef.current = next;
      setHintTasks(next);
    }
  }

  async function generateHints(indices?: number[]) {
    if (!editing) return;
    const snapshot = editing;
    const selected = indices ?? snapshot.songs.map((_, index) => index);
    const key = indices?.length === 1 ? songHintKey(indices[0]) : ALL_HINTS;
    if (!selected.length || selected.some(index => !snapshot.songs[index]?.title.trim() ||
      !snapshot.songs[index]?.artist.trim())) {
      setHintFeedback(old => ({ ...old, [key]: {
        text: 'Сначала укажи название и исполнителя для выбранных песен.',
        error: true,
      } }));
      return;
    }
    await runHintTask(key, 'generate', async () => {
      let succeeded = 0;
      let failed = 0;
      const preferences = { style: humorStyle, humorBrief: humorBrief.trim() };
      for (let offset = 0; offset < selected.length; offset += 30) {
        const batch = selected.slice(offset, offset + 30);
        const songs = batch.map(index => ({
          title: snapshot.songs[index].title,
          artist: snapshot.songs[index].artist,
          category: snapshot.songs[index].category || 'Разное',
        }));
        await requestHints({ songs, ...preferences }, results => {
        const updates = new Map<number, HintResult>();
        for (const result of results) {
          const index = batch[result.index];
          if (index === undefined) continue;
          if (result.hints.length === 1) { updates.set(index, result); succeeded++; }
        }
        failed = selected.length - succeeded;
        // Apply each batch immediately. Successful results survive a later batch failure.
        setEditing(current => {
          if (!current || current.id !== snapshot.id) return current;
          return { ...current, songs: current.songs.map((song, index) => {
            const expected = snapshot.songs[index];
            const result = updates.get(index);
            if (!result || !expected || song.title !== expected.title ||
              song.artist !== expected.artist || song.youtubeId !== expected.youtubeId || song.category !== expected.category) return song;
            return { ...song, hints: result.hints, hintSourceUrl: result.sourceUrl, introHint: song.introHint?.trim() || result.hints[0] };
          }) };
        });
        setHintFeedback(old => ({ ...old, [key]: { text: `Готово: ${succeeded} из ${selected.length} песен`, error: false } }));
        });
      }
      if (!succeeded) throw new Error('Не удалось подготовить подсказки по источникам. Можно попробовать ещё раз или написать подсказку вручную.');
      const savedMessage = indices?.length === 1
        ? 'Подсказка AI готова. Проверь текст и сохрани нужную подсказку.'
        : `Подсказки готовы для ${succeeded} песен. Проверь и сохрани их.`;
      return failed ? `${savedMessage} Для ${failed} песен не нашлось подходящей подсказки.` : savedMessage;
    });
  }

  async function saveHints(indices?: number[]) {
    if (!editing) return;
    const game = editing;
    const selected = indices ?? game.songs.map((_, index) => index);
    const key = indices?.length === 1 ? songHintKey(indices[0]) : ALL_HINTS;
    if (!game.id) {
      setHintFeedback(old => ({ ...old, [key]: {
        text: 'Сначала сохрани новую игру, затем отдельно сохраняй подсказки.',
        error: true,
      } }));
      return;
    }
    if (!selected.length) return;
    const stored = catalog?.games.find(item => item.id === game.id);
    if (!stored || selected.some(index => {
      const current = game.songs[index]; const previous = stored.songs[index];
      return !current || !previous || current.title !== previous.title || current.artist !== previous.artist || current.youtubeId !== previous.youtubeId;
    })) {
      setHintFeedback(old => ({ ...old, [key]: { text: 'Сначала сохрани игру: список песен изменился.', error: true } }));
      return;
    }
    await runHintTask(key, 'save', async () => {
      const updates = selected.map(index => {
        const song = game.songs[index];
        return {
          index, title: song.title, artist: song.artist, youtubeId: song.youtubeId,
          hints: (song.hints ?? []).map(hint => hint.trim()).filter(Boolean),
          introHint: song.introHint?.trim() ?? '',
          hintSourceUrl: song.hintSourceUrl ?? null,
        };
      });
      await post({ action: 'saveHints', id: game.id, updates });
      await refresh();
      return indices?.length === 1
        ? 'Сохранено! Остальные песни не изменились.'
        : 'Все выбранные подсказки сохранены.';
    });
  }

  async function roomAction(action: 'resume' | 'delete', room: string) {
    if (action === 'delete' && !window.confirm(
      'Удалить комнату ' + room + '? Участники, очки и история этой комнаты будут удалены безвозвратно. Подборка песен останется.',
    )) return;
    await perform(async () => {
      const result = await postAI<{ room: string; token: string }>('/api/history', { action, room });
      if (action === 'resume') {
        localStorage.setItem('melody-session', JSON.stringify({ room: result.room, token: result.token, role: 'host' }));
        router.push('/?room=' + encodeURIComponent(result.room));
        return;
      }
      try {
        const saved = JSON.parse(localStorage.getItem('melody-session') ?? 'null');
        if (saved?.room === room) localStorage.removeItem('melody-session');
      } catch { /* Invalid legacy local storage must not block removal. */ }
      setHistory(old => old.filter(game => game.id !== room));
      // Reload the first page so offset pagination remains consistent.
      const res = await fetch('/api/history', { cache: 'no-store' });
      if (!res.ok) {
        setHistoryNext(null);
        setHistoryError('Комната удалена, но список не удалось обновить. Обновите страницу.');
        return;
      }
      const data = await res.json();
      setHistory(data.games); setHistoryNext(data.nextOffset); setHistoryError('');
    });
  }

  async function loadMoreRooms() {
    if (historyNext === null) return;
    await perform(async () => {
      const res = await fetch('/api/history?offset=' + historyNext, { cache: 'no-store' });
      if (!res.ok) throw new Error('Не удалось загрузить остальные комнаты');
      const data: { games: HistoricGame[]; nextOffset: number | null } = await res.json();
      setHistory(old => [...old, ...data.games.filter(game => !old.some(item => item.id === game.id))]);
      setHistoryNext(data.nextOffset);
    });
  }

  async function downloadHistory() {
    await perform(async () => {
      const games: HistoricGame[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const res: Response = await fetch(`/api/history?offset=${offset}`, { cache: 'no-store' });
        const data: { games: HistoricGame[]; nextOffset: number | null; error?: string } = await res.json();
        if (!res.ok) throw new Error(data.error || 'Не удалось выгрузить историю игр');
        games.push(...(data.games as HistoricGame[]));
        offset = typeof data.nextOffset === 'number' ? data.nextOffset : null;
      }
      const exportData = JSON.stringify({ exportedAt: new Date().toISOString(), games }, null, 2);
      const url = URL.createObjectURL(new Blob([exportData], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `melody-history-${new Date().toISOString().slice(0,10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  const readonly = editing?.owner_id === null;
  const openEditing = (game: GameSet) => {
    setLibraryLaunch(undefined);
    setHintFeedback({});
    setGenerationFeedback([]); setGenerationProgress('');
    startRequestRef.current = null;
    setStartingPoints(game.starting_points ?? 300);
    setEditing({ ...game, categories: mergeCategories(game.categories ?? [], game.songs) });
  };
  const patchTrack = (index: number, update: Partial<Track>) => {
    setHintFeedback(old => {
      const next = { ...old };
      delete next[songHintKey(index)];
      delete next[ALL_HINTS];
      return next;
    });
    setEditing(g => g ? { ...g, songs: g.songs.map((s, i) => {
      if (i !== index) return s;
      const changed = (update.title !== undefined && update.title !== s.title) ||
        (update.artist !== undefined && update.artist !== s.artist);
      return { ...s, ...update, ...(changed ? discardGeneratedHint(s) : {}) };
    }) } : g);
  };
  const moveTrack = (index: number, offset: number) => setEditing(g => {
    if (!g || index + offset < 0 || index + offset >= g.songs.length) return g;
    const next = [...g.songs]; [next[index], next[index + offset]] = [next[index + offset], next[index]];
    return { ...g, songs: next };
  });
  return <main className={`${layoutStyles.shell} ${layoutStyles["admin-shell"]}`}>
    <header className={layoutStyles.header}><Link className={layoutStyles.brand} href="/">♫ melody<span className={layoutStyles["brand-dot"]}>.</span></Link><span className={layoutStyles.tag}>ИГРЫ И ПОДБОРКИ</span><div className={layoutStyles["header-actions"]}>{catalog?.user ? <><span>{catalog.user.name}</span><Link className={layoutStyles["admin-link"]} href="/billing" target="_blank" rel="noopener noreferrer">AI-кредиты</Link><button className={layoutStyles["text-button"]} disabled={busy || anyHintBusy} onClick={() => perform(async () => { await authClient.signOut(); setEditing(null); await refresh(); })}>Выйти</button></> : <button className="secondary" onClick={login}>Войти через Google</button>}</div></header>
    <ErrorToast message={error} />
    {catalog?.user && <section className={`${layoutStyles.panel} starting-points-panel`}>
      <label>Стартовый баланс участников
        <input type="number" inputMode="numeric" step="1" min="1" max="100000"
          disabled={busy || anyHintBusy} value={startingPoints} onChange={e => setStartingPoints(Number(e.target.value))} />
      </label>
      <p className={layoutStyles.muted}>По умолчанию 300 очков. Начисляются каждому при входе в новую комнату.
        Ставка не может превышать текущий баланс игрока.</p>
    </section>}
    {!catalog ? <div className={layoutStyles.panel}>Загружаем игры…</div> : !editing ? <>
      <div className={styles.catalogHeader}><div><span className={layoutStyles.eyebrow}>ТВОЯ МУЗЫКАЛЬНАЯ КОЛЛЕКЦИЯ</span><h1>Игры для любой компании</h1><p className={layoutStyles.muted}>Выбери готовый набор или создай свой. Комнату для игроков можно открыть в любой момент.</p></div><div className={styles.editorActions}>{catalog.user && <SongLibraryPicker gameUsage={gameUsage} selected={new Set<string>()} onBuild={() => { openEditing({ ...emptyGame(), starting_points: startingPoints }); setLibraryLaunch({ category: 'Разное', key: Date.now() }); }} />}<button className={styles.newGame} disabled={!catalog.user} onClick={() => openEditing({ ...emptyGame(), starting_points: startingPoints })}>+ Создать игру</button>{catalog.aiWizardEnabled && catalog.user && <Link className={styles.aiWizardEntry} href="/admin/ai-game">✦ Создать игру с AI</Link>}</div></div>
      {!catalog.user && <div id="my-rooms" className={styles.loginHint}>{catalog.googleConfigured ? 'Войди через Google, чтобы открыть свои комнаты, создавать и копировать игры.' : 'Для доступа к сохранённым комнатам и наборам нужно подключить вход через Google.'}</div>}
      {catalog.user && <section id="my-rooms" className={`${layoutStyles.panel} ${styles.history}`}>
        <h2>Мои комнаты</h2>
        <p className={layoutStyles.muted}>Продолжай сохранённую игру с любого устройства или создай новую из музыкальной подборки.</p>
        <a className={layoutStyles["display-link"]} href="#my-game-sets">+ Создать новую комнату из подборки</a>
        {historyOwner === catalog.user.id ? <>
          {historyError && <p role="alert">{historyError}</p>}
          {history.length === 0 && !historyError && <p className={layoutStyles.muted}>Пока нет сохранённых комнат этого аккаунта.</p>}
          {history.map(game => <article key={game.id}>
            <strong>Комната {game.id} · {game.status === 'finished' ? 'Завершена' : game.status === 'lobby' ? 'Ожидает игроков' : 'В процессе'}</strong>
            <div><time>{game.startedAt ? new Date(game.startedAt).toLocaleString('ru-RU') : 'Игра ещё не началась'}</time><span className={layoutStyles.muted}> · {game.roundsPlayed} из {game.totalRounds} песен · {game.players.length} участников</span></div>
            <div className={styles.roomActions}>
              <button disabled={busy} onClick={() => roomAction('resume', game.id)}>{game.status === 'finished' ? 'Открыть результаты' : 'Открыть пульт'}</button>
              <button className={`secondary ${styles.deleteRoom}`} disabled={busy} onClick={() => roomAction('delete', game.id)}>Удалить</button>
            </div>
            {game.players.length > 0 && <details><summary>Результаты игроков</summary><ol>{game.players.map(p => <li key={p.id}>{p.name} — <strong>{p.score}</strong> очков</li>)}</ol></details>}
          </article>)}
          {historyNext !== null && <button className="secondary" disabled={busy} onClick={loadMoreRooms}>Показать ещё комнаты</button>}
          {history.length > 0 && <button className="secondary" disabled={busy} onClick={downloadHistory}>Скачать историю (JSON)</button>}
        </> : <p className={layoutStyles.muted} role="status">Загружаем комнаты…</p>}
      </section>}
      <h2>Общие игры</h2><div className={styles.catalogGrid}>{catalog.games.filter(g => !g.owner_id).map(g => <article className={`${layoutStyles.panel} ${styles.gameCard}`} key={g.id}><span className={styles.gameMark}>♫</span><span className={layoutStyles.eyebrow}>ОБЩИЙ НАБОР</span><h2>{g.title}</h2><p className={layoutStyles.muted}>{g.description}</p><p>{g.songs.length} песен</p><button className="secondary" onClick={() => openEditing(g)}>Посмотреть песни</button><button disabled={!catalog.user || busy} onClick={() => copy(g.id)}>Скопировать к себе</button></article>)}</div>
      <h2 id="my-game-sets" className={styles.sectionTitle}>Мои игры</h2>{catalog.user ? <div className={styles.catalogGrid}>{catalog.games.filter(g => g.owner_id === catalog.user?.id).map(g => <article className={`${layoutStyles.panel} ${styles.gameCard}`} key={g.id}><span className={styles.gameMark}>♪</span><span className={layoutStyles.eyebrow}>МОЯ ИГРА</span><h2>{g.title}</h2><p className={layoutStyles.muted}>{g.description || 'Своя музыкальная подборка'}</p><p>{g.songs.length} песен</p><button className="secondary" onClick={() => openEditing(g)}>Редактировать</button><button disabled={busy || !g.songs.length || !Number.isSafeInteger(startingPoints) || startingPoints < 1 || startingPoints > 100000} onClick={() => start(g.id)}>Создать комнату</button></article>)}{catalog.games.every(g => g.owner_id !== catalog.user?.id) && <p className={layoutStyles.muted}>Пока нет своих игр. Создай игру или скопируй общий набор.</p>}</div> : <p className={layoutStyles.muted}>Здесь будут игры, которые ты создашь или скопируешь.</p>}

    </> : <>
      <button className={`${layoutStyles["text-button"]} ${styles.back}`} disabled={busy || anyHintBusy} onClick={() => { setEditing(null); setHintFeedback({}); }}>← Все игры</button><div className={styles.catalogHeader}><div><span className={layoutStyles.eyebrow}>{readonly ? 'ОБЩАЯ ИГРА · ТОЛЬКО ПРОСМОТР' : 'РЕДАКТОР ИГРЫ'}</span><h1>{editing.title || 'Новая игра'}</h1><p className={layoutStyles.muted}>Подготовь список песен и баллы до начала игры.</p></div><div className={styles.editorActions}>{readonly ? <><button disabled={!catalog.user || busy} onClick={() => copy(editing.id)}>Скопировать к себе</button><button className="secondary" disabled={!catalog.user || busy || !Number.isSafeInteger(startingPoints) || startingPoints < 1 || startingPoints > 100000} onClick={() => start(editing.id)}>Создать комнату</button></> : <><button disabled={busy || anyHintBusy} onClick={save}>Сохранить игру</button><button className="secondary" disabled={busy || anyHintBusy || !editing.songs.length || !Number.isSafeInteger(startingPoints) || startingPoints < 1 || startingPoints > 100000} onClick={startEdited}>Сохранить и создать комнату</button></>}</div></div>
      <section className={layoutStyles.panel}><fieldset className={styles.editorFields} disabled={busy}><div className={styles.editorMeta}><label>Название игры<input disabled={readonly} value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} placeholder="Например, Вечеринка 2000-х" /></label><label>Описание<input disabled={readonly} value={editing.description} onChange={e => setEditing({ ...editing, description: e.target.value })} placeholder="Для кого и какое настроение" /></label></div>
      {!readonly && <ManualGenerationPanel key={editing.id || 'new'} brief={editing.music_brief ?? ''} categories={mergeCategories(editing.categories ?? [], editing.songs)} songs={editing.songs} busy={busy || anyHintBusy}
        onLibrary={catalog.user && editing.songs.length < 100 ? category => setLibraryLaunch({ category, key: Date.now() }) : undefined}
        onBrief={music_brief => setEditing(current => current ? { ...current, music_brief } : current)} onCategories={updateCategories}
        onSuggest={suggestCategories} onGenerate={generateCategories} progress={generationProgress} feedback={generationFeedback}
        hintControls={<details className={generationStyles.categoryForm}><summary>Настройки шуток (необязательно)</summary><section className={styles.hintTone} aria-label="Настройки юмора AI">
        <h3>Как должна звучать шутка?</h3>
        <p className={layoutStyles.muted}>Меньше шаблонных AI-фраз, больше живой человеческой речи. Выбери тон для следующей генерации.</p>
        <div className={styles.hintToneOptions} role="group" aria-label="Стиль подсказок">
          {humorModes.map(mode => <button key={mode.id} type="button"
            aria-pressed={humorStyle === mode.id}
            className={humorStyle === mode.id ? `${styles.hintToneOption} ${styles.hintToneSelected}` : styles.hintToneOption}
            onClick={() => setHumorStyle(mode.id)}>
            <strong>{mode.title}</strong><span>{mode.example}</span>
          </button>)}
        </div>
        <label>Пожелания к шуткам (необязательно)
          <textarea maxLength={300} rows={3} value={humorBrief}
            onChange={e => setHumorBrief(e.target.value)}
            placeholder="Например: шутки как у друзей на кухне, немного самоиронии, без пафоса и банальных метафор" />
        </label>
        <p className={layoutStyles.hint}>Эти настройки используются только при следующей генерации. Уже выбранные и сохранённые подсказки не меняются.</p>
      </section></details>} />}

      <div className={styles.tableHeading}><div><span className={layoutStyles.eyebrow}>СОСТАВ ИГРЫ</span><h2>Песни · {editing.songs.length}</h2></div>{!readonly && <button className={`secondary ${styles.tableAdd}`} disabled={anyHintBusy || editing.songs.length >= 100} onClick={() => setEditing({ ...editing, songs: [...editing.songs, blankSong()] })}>+ Добавить песню</button>}</div>
      {!readonly && catalog.user &&
        <SongLibraryPicker gameUsage={gameUsage} key={libraryLaunch?.key ?? 'library'} preset={libraryLaunch} disabled={busy || anyHintBusy}
          categories={mergeCategories(editing.categories ?? [], editing.songs)} remaining={100 - editing.songs.length}
          selected={new Set(editing.songs.map(song => song.youtubeId))}
          add={(songs, category) => setEditing(current => {
            if (!current || current.owner_id === null) return current;
            const existing = new Set(current.songs.map(song => song.youtubeId));
            const chosen = songs.filter(song => !existing.has(song.youtubeId)).slice(0, 100 - current.songs.length);
            const points = mergeCategories(current.categories ?? [], current.songs).find(item => musicKey(item.title) === musicKey(category))?.points ?? 10;
            return { ...current, songs: [...current.songs, ...chosen.map(song => ({
              ...blankSong(), title: song.title, artist: song.artist, youtubeId: song.youtubeId, category, points,
            }))] };
          })} />}
      <div className={styles.tableScroll}><table><thead><tr><th>№</th><th>Название</th><th>Исполнитель</th><th>Категория</th><th>YouTube ID</th><th>Начало, сек.</th><th>Баллы</th><th>Видео</th>{!readonly && <th>Порядок</th>}</tr></thead><tbody>{editing.songs.map((s, i) => <tr key={i}><td>{i+1}</td><td><input aria-label={`Название песни ${i+1}`} disabled={readonly || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])} value={s.title} onChange={e => patchTrack(i, { title: e.target.value })} /></td><td><input aria-label={`Исполнитель ${i+1}`} disabled={readonly || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])} value={s.artist} onChange={e => patchTrack(i, { artist: e.target.value })} /></td><td><input aria-label={`Категория песни ${i+1}`} disabled={readonly || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])} value={s.category || 'Разное'} maxLength={60} onChange={e => patchTrack(i, { category: e.target.value })} /></td><td><input aria-label={`YouTube ID ${i+1}`} disabled={readonly || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])} value={s.youtubeId} onChange={e => patchTrack(i, { youtubeId: e.target.value })} placeholder="11 символов" /></td><td><input className={styles.pointsInput} aria-label={`Начало в секундах ${i+1}`} disabled={readonly || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])} type="number" min="0" max="86400" step="1" value={s.startSeconds ?? 0} onChange={e => patchTrack(i, { startSeconds: Number(e.target.value) })} /></td><td><input className={styles.pointsInput} aria-label={`Баллы ${i+1}`} disabled={readonly || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])} type="number" min="0" max="100000" value={s.points} onChange={e => patchTrack(i, { points: Number(e.target.value) })} /></td><td>{/^[\w-]{11}$/.test(s.youtubeId) ? <button className={layoutStyles["text-button"]} onClick={() => setPreview(s)}>▶ Посмотреть</button> : <a className={layoutStyles["search-link"]} target="_blank" rel="noreferrer" href={`https://www.youtube.com/results?search_query=${encodeURIComponent(s.artist + ' ' + s.title)}`}>Найти</a>}</td>{!readonly && <td><div className={styles.rowActions}><button aria-label="Поднять песню" disabled={anyHintBusy || i === 0} onClick={() => moveTrack(i,-1)}>↑</button><button aria-label="Опустить песню" disabled={anyHintBusy || i === editing.songs.length-1} onClick={() => moveTrack(i,1)}>↓</button><button aria-label="Удалить песню" disabled={anyHintBusy} onClick={() => setEditing({ ...editing, songs: editing.songs.filter((_, n) => n !== i) })}>×</button></div></td>}</tr>)}</tbody></table>{editing.songs.length === 0 && <p className={layoutStyles.muted}>Пока нет песен. Добавь первую вручную или с помощью AI.</p>}</div>
      <div className={styles.mobileList} role="region" aria-label="Песни в игре">
        {editing.songs.map((song, i) => {
          const canPreview = /^[\w-]{11}$/.test(song.youtubeId);
          return <article className={canPreview ? `${styles.mobileCard} ${styles.withPreview}` : styles.mobileCard} key={i}>
            <details>
              <summary><span className={styles.cardIndex}>{i+1}</span><span className={styles.cardTitle}><strong>{song.title || 'Новая песня'}</strong><small>{song.artist || 'Исполнитель не указан'} · {song.points} очков · {song.startSeconds ?? 0} с</small></span><span aria-hidden="true">⌄</span></summary>
              <div className={styles.cardFields}>
                <label>Название<input disabled={readonly || anyHintBusy} value={song.title} onChange={e => patchTrack(i,{title:e.target.value})} /></label>
                <label>Исполнитель<input disabled={readonly || anyHintBusy} value={song.artist} onChange={e => patchTrack(i,{artist:e.target.value})} /></label>
                <label>Категория<input disabled={readonly || anyHintBusy} value={song.category || 'Разное'} maxLength={60} onChange={e => patchTrack(i,{category:e.target.value})} /></label>
                <label>YouTube ID<input disabled={readonly || anyHintBusy} value={song.youtubeId} placeholder="11 символов" onChange={e => patchTrack(i,{youtubeId:e.target.value})} /></label>
                <div className={styles.cardNumbers}>
                  <label>Начало, сек.<input type="number" inputMode="numeric" min="0" max="86400" step="1" disabled={readonly || anyHintBusy} value={song.startSeconds ?? 0} onChange={e => patchTrack(i,{startSeconds:Number(e.target.value)})} /></label>
                  <label>Баллы<input type="number" inputMode="numeric" min="0" max="100000" disabled={readonly || anyHintBusy} value={song.points} onChange={e => patchTrack(i,{points:Number(e.target.value)})} /></label>
                </div>
                {!canPreview && <a className={layoutStyles["search-link"]} target="_blank" rel="noreferrer" href={`https://www.youtube.com/results?search_query=${encodeURIComponent(song.artist + " " + song.title)}`}>Найти видео</a>}
                {!readonly && <div className={styles.cardActions}>
                  <button type="button" className="secondary" disabled={anyHintBusy || i===0} onClick={() => moveTrack(i,-1)}>↑ Выше</button>
                  <button type="button" className="secondary" disabled={anyHintBusy || i===editing.songs.length-1} onClick={() => moveTrack(i,1)}>↓ Ниже</button>
                  <button type="button" className="secondary" disabled={anyHintBusy} onClick={() => setEditing({...editing,songs:editing.songs.filter((_,n)=>n!==i)})}>Удалить</button>
                </div>}
              </div>
            </details>
            {canPreview && <button className={`secondary ${styles.previewButton}`} type="button"
              aria-label={`Посмотреть видео: ${song.title || 'песня ' + (i + 1)}`}
              onClick={() => setPreview(song)}><span aria-hidden="true">▶</span></button>}
          </article>;
        })}
      </div>
      {!readonly && editing.songs.length > 0 && <div className={hintStyles["hint-editor"]} aria-busy={Boolean(hintTasks[ALL_HINTS])}>
        <h3>Предыгровые подсказки для всей игры</h3>
        <button className="secondary" disabled={busy || anyHintBusy} onClick={() => generateHints()}>
          {hintTasks[ALL_HINTS] === 'generate' ? '✦ Генерируем подсказки…' : '✦ Сгенерировать для всех песен'}
        </button>
        <button disabled={busy || anyHintBusy || !editing.id} onClick={() => saveHints()}>
          {hintTasks[ALL_HINTS] === 'save' ? 'Сохраняем все подсказки…' : 'Сохранить подсказки всех песен'}
        </button>
        <ErrorToast message={hintFeedback[ALL_HINTS]?.error ? hintFeedback[ALL_HINTS].text : null} />
        {hintFeedback[ALL_HINTS]?.text && !hintFeedback[ALL_HINTS].error && <p className={styles.hintJobSuccess} role="status">{hintFeedback[ALL_HINTS].text}</p>}
        {!editing.id && <p className={layoutStyles.hint}>Для отдельного сохранения подсказок сначала нажми «Сохранить игру».</p>}
      </div>}
      <h2>Одна предыгровая подсказка на песню</h2>
      <p className={layoutStyles.muted}>AI пишет по одной подсказке на песню. Проверь текст перед игрой: игроки прочитают его до запуска песни.</p>
      {editing.songs.map((s,i) => <div className={hintStyles["hint-editor"]} data-testid="song-hint-editor" aria-busy={Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])} key={i}>
        <h3>{i+1}. {s.artist || 'Исполнитель'} — {s.title || 'Название'}</h3>
        {!readonly && s.hints?.length === 1 && s.introHint?.trim() && s.introHint !== s.hints[0] && <div className="hint-editor-suggestion">
          <p>Подсказка AI: {s.hints[0]}</p>
          <HintSourceLink url={s.hintSourceUrl} />
          <button type="button" className="secondary" disabled={Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])}
            onClick={() => patchTrack(i, { introHint: s.hints?.[0] })}>Использовать подсказку AI</button>
        </div>}
        <label>Подсказка, которую увидят игроки
          <textarea disabled={readonly || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])} maxLength={220} value={s.introHint ?? s.hints?.[0] ?? ''}
            aria-label={`Подсказка к песне ${i+1}`}
            onChange={e => patchTrack(i, { introHint: e.target.value })}
            placeholder="Напиши подсказку или сгенерируй её" />
        </label>
        {s.hints?.length === 1 && (s.introHint ?? s.hints[0]) === s.hints[0] && <HintSourceLink url={s.hintSourceUrl} />}
        {!readonly && <>
          <button className="secondary" disabled={busy || hintGenerationBusy || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])}
            onClick={() => generateHints([i])}>
            {hintTasks[songHintKey(i)] === 'generate' ? '✦ Генерируем для этой песни…' : '✦ Сгенерировать подсказку'}
          </button>
          <button disabled={busy || !editing.id || Boolean(hintTasks[ALL_HINTS] || hintTasks[songHintKey(i)])}
            onClick={() => saveHints([i])}>
            {hintTasks[songHintKey(i)] === 'save' ? 'Сохраняем эту песню…' : 'Сохранить подсказку этой песни'}
          </button>
          <ErrorToast message={hintFeedback[songHintKey(i)]?.error ? hintFeedback[songHintKey(i)].text : null} />
          {hintFeedback[songHintKey(i)]?.text && !hintFeedback[songHintKey(i)].error && <p className={styles.hintJobSuccess} role="status">{hintFeedback[songHintKey(i)].text}</p>}
        </>}
      </div>)}
      </fieldset></section>
    </>}
    {preview && <div className={styles.previewBackdrop} onClick={() => setPreview(null)}><div className={`${styles.previewDialog} ${layoutStyles.panel}`} role="dialog" aria-modal="true" aria-label="Предпросмотр видео" onClick={e => e.stopPropagation()}><div className={styles.previewHeader}><h2>{preview.artist} — {preview.title}</h2><button aria-label="Закрыть" className={layoutStyles["text-button"]} onClick={() => setPreview(null)}>✕</button></div><div className={layoutStyles.video}><iframe title={`Предпросмотр ${preview.title}`} src={`https://www.youtube.com/embed/${preview.youtubeId}?start=${preview.startSeconds ?? 0}&playsinline=1`} allow="encrypted-media; picture-in-picture" allowFullScreen /></div><p className={layoutStyles.muted}>Начало: {preview.startSeconds ?? 0} сек. Проверь, что видео доступно и это нужная версия песни.</p></div></div>}
  </main>;
}
