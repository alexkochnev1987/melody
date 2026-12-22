'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { generatedSongPoints } from '@/lib/ai-game/difficulty';
import { requestHints } from '@/lib/hint-stream';
import { useRoomTransport } from '@/hooks/use-room-transport';
import { authClient } from '@/lib/auth-client';
import { QRCodeSVG } from 'qrcode.react';
import HostPlayer, { type HostPlayerHandle, type PlaybackPosition } from './host-player';
import ConnectionStatus from './connection-status';
import PlayerScreen from './player-screen';
import PlayerMenu from './player-menu';
import SongBoard from './song-board';
import { AuctionSummary } from './auction-panel';
import RoundResult from './round-result';
import HostRanking from './host-ranking';
import HintSourceLink from './components/hint-source-link';
import { ErrorToast } from './components/toast-provider';

type DraftSong = { draftId: number; hintRevision: number; hintEdited?: boolean; hintSourceUrl?: string; title: string; artist: string; youtubeId: string; points: number; category: string; hints: string[]; introHint?: string; candidateId?: string; videoTitle?: string; channel?: string; verification?: 'verified' | 'unavailable' | 'missing' };
type Session = { room: string; token: string; playerId?: string; role: 'host' | 'player' | 'display'; recoveryCode?: string };
type PendingClip = { id: string; songId: string; room: string; controller?: string; claimId?: string };
const pendingClipKey = 'melody-pending-clip';
const playbackControllerKey = 'melody-playback-controller';
type RecoverablePlayer = { room: string; token: string; playerId: string; name: string; score: number; restored: true };

class GameRequestError extends Error {}
async function api(body: unknown, token?: string, bounded = false) {
  const request = new AbortController();
  const timer = bounded ? setTimeout(() => request.abort(), 8000) : undefined;
  try {
    const res = await fetch('/api/game', { method: 'POST', signal: request.signal, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new GameRequestError(data.error || 'Ошибка');
    return data;
  } finally { clearTimeout(timer); }
}
const emptySong = (draftId: number): DraftSong => ({ draftId, hintRevision: 0, title: '', artist: '', youtubeId: '', points: 10, category: 'Разное', hints: [], introHint: '' });
function commandId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export default function Home() {
  const [playerTableOpen, setPlayerTableOpen] = useState(false);
  const [hostTableKey, setHostTableKey] = useState<string | null>(null);
  const [playerReload, setPlayerReload] = useState<{ key: string; attempt: number; remaining: number | null } | null>(null);
  const [playerFailureKey, setPlayerFailureKey] = useState<string | null>(null);
  const [pendingClip, setPendingClip] = useState<PendingClip | null>(null);
  const [clipSubmitting, setClipSubmitting] = useState(false);
  const [failedClipId, setFailedClipId] = useState<string | null>(null);
  const clipInFlight = useRef(false);
  const [session, setSession] = useState<Session | null>(null);
  const [screenController, setScreenController] = useState<string>();
  const controllerInitialized = useRef(false);
  const playbackStarting = useRef(false);
  const activeClaim = useRef<string | undefined>(undefined);
  const claimReadyUntil = useRef(0);
  const claimBudget = useRef<number | null | undefined>(undefined);
  const { state, connected, connectionStatus, latestRoom, refresh, reset: resetRoom, roomMissing } = useRoomTransport(session);
  const controlsDisplay = session?.role === 'display' && !!session.token && !!screenController;
  const controlsPlayback = !!screenController && (session?.role === 'host' || controlsDisplay);
  const otherScreenPlaying = state?.playbackActive === true &&
    (state.playbackController ?? undefined) !== screenController;
  const managesAuction = controlsPlayback && state?.auctionEnabled && state.status === 'bidding';
  const hostAuction = session?.role === 'host' && managesAuction;
  const tableKey = state ? `${state.id}:${state.round}:${state.song.id}` : null;
  const hostTableOpen = hostAuction && tableKey === hostTableKey;
  const clipPending = controlsPlayback && state?.status === 'playing' && !!state.currentBid &&
    pendingClip?.room === state.id && pendingClip?.songId === state.song.id &&
    (pendingClip.controller ?? null) === (state.playbackController ?? null) &&
    (pendingClip.claimId ?? null) === (state.playbackClaimId ?? null);
  const tvAwaitingJudgment = controlsDisplay && state?.status === 'awaitingJudgment';
  const unlimitedPlayback = state?.auctionEnabled && (
    ['openAnswer','secondBuzzed','revealed','finished'].includes(state.status) ||
    (state.status === 'selected' && state.skipAuction && !state.currentBid));
  const playbackSongKey = state && state.hostSong ? `${state.id}:${state.hostSong.id}` : null;
  const playbackKey = playbackSongKey ? `${playbackSongKey}:${unlimitedPlayback ? 'unlimited' : 'limited'}` : null;
  const activeReload = playerReload?.key === playbackKey ? playerReload : null;
  const playerFailed = !!playbackKey && playerFailureKey === playbackKey;
  const activeStatus = state?.status;
  const activeRoomId = state?.id;
  const activeSongId = state?.song.id;
  const serverPlaying = state?.playbackActive;
  const [room, setRoom] = useState('');
  const [invitedRoom, setInvitedRoom] = useState('');
  const [useDifferentCode, setUseDifferentCode] = useState(false);
  const [name, setName] = useState('');
  const [songs, setSongs] = useState<DraftSong[]>(() => [emptySong(0)]);
  const nextDraftId = useRef(1);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiCount, setAiCount] = useState(10);
  const [startingPoints, setStartingPoints] = useState(300);
  const [previewId, setPreviewId] = useState('');
  const [error, setError] = useState('');
  const [generationError, setGenerationError] = useState<{ message: string } | null>(null);
  const [recoverable, setRecoverable] = useState<RecoverablePlayer | null>(null);
  const [checkedRecoveryRoom, setCheckedRecoveryRoom] = useState('');
  const [manualRecoveryCode, setManualRecoveryCode] = useState('');
  const [redeemingRecovery, setRedeemingRecovery] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const hintInFlight = useRef(false);
  const generationAttempt = useRef<{fingerprint:string;id:string}|null>(null);
  const [hintRun, setHintRun] = useState<{ targets: Map<number, number>; finished: boolean; error?: string } | null>(null);
  const [awardTo, setAwardTo] = useState('');
  const [scorePlayerId, setScorePlayerId] = useState('');
  const [adjustment, setAdjustment] = useState('0');
  const [copiedDisplayRoom, setCopiedDisplayRoom] = useState<string>();
  const scoreDelta = Number(adjustment);
  const [inviteOrigin, setInviteOrigin] = useState('');
  const player = useRef<HostPlayerHandle>(null);
  const displayScoreDialog = useRef<HTMLDialogElement>(null);
  const savedPosition = useRef<PlaybackPosition | null>(null);
  const [playedSongKey, setPlayedSongKey] = useState<string | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerIsPlaying, setPlayerIsPlaying] = useState(false);
  const currentPlayback = useRef(false);
  const handlePlaybackChange = useCallback((playing: boolean) => {
    currentPlayback.current = playing;
    setPlayerIsPlaying(playing);
    if (playing) {
      claimReadyUntil.current = 0;
      setPlayedSongKey(playbackSongKey);
    }
  }, [playbackSongKey]);
  const hasPlayed = !!playbackSongKey && playedSongKey === playbackSongKey;
  // A reloaded host tab can recover the known wager boundary, but not an
  // arbitrary position reached later in an unrestricted song.
  const fallbackPosition = state?.currentBid && unlimitedPlayback &&
    (['openAnswer','secondBuzzed'].includes(state.status) || state.roundResult)
    ? (state.hostSong?.startSeconds ?? 0) + state.currentBid.seconds : undefined;
  const continuationLabel = hasPlayed || fallbackPosition !== undefined ? 'Продолжить' : 'Включить мелодию';
  const playbackSync = useRef<Promise<void>>(Promise.resolve());
  const [playerMessage, setPlayerMessage] = useState('');
  const lastStatus = useRef('');
  const autoPlaySong = useRef<string | null>(null);
  const playbackBlocked = useCallback(() => setPlayerMessage('Браузер заблокировал автозапуск. Нажмите кнопку воспроизведения.'), []);
  const playbackError = useCallback(() => {
    setPlayerFailureKey(playbackKey);
    setPlayerMessage('Музыка не загрузилась. Перезагрузите плеер или пропустите раунд.');
  }, [playbackKey]);
  useEffect(() => {
    queueMicrotask(() => {
      if (!controllerInitialized.current) {
        controllerInitialized.current = true;
        // A refresh of this tab retains ownership, but a newly opened tab
        // gets a fresh ID even if the browser copied its session storage.
        let id = commandId();
        try {
          const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
          if (navigation?.type === 'reload') id = sessionStorage.getItem(playbackControllerKey) || id;
          sessionStorage.setItem(playbackControllerKey, id);
        } catch { /* An in-memory ID still isolates the current screen. */ }
        setScreenController(id);
      }
      try {
        const clip = JSON.parse(sessionStorage.getItem(pendingClipKey) ?? 'null') as PendingClip | null;
        if (clip?.id && clip.songId && clip.room) setPendingClip(clip);
      } catch { /* The active tab can still retry if browser storage is unavailable. */ }
      const params = new URLSearchParams(window.location.search);
      const code = params.get('room')?.toUpperCase();
      if (code) setRoom(code);
      if (code && params.get('display') === '1') setSession({ room: code, role: 'display', token: '' });
      else {
        if (code && /^[A-Z0-9]{6}$/.test(code)) setInvitedRoom(code);
        try {
          const saved = JSON.parse(localStorage.getItem('melody-session') || 'null') as Session | null;
          if (saved && (!code || saved.room === code)) setSession(saved);
        } catch { localStorage.removeItem('melody-session'); }
      }
    });
  }, []);
  const enter = (value: Session) => { localStorage.setItem('melody-session', JSON.stringify(value)); setSession(value); window.history.replaceState(null, '', `/?room=${value.room}`); };
  // The regular saved session is restored automatically. If only the HttpOnly
  // guest identity survives, offer a one-tap return to the same participant.
  // We never create another player or reset their score during this lookup.
  useEffect(() => {
    if (session || !/^[A-Z0-9]{6}$/.test(room)) return;
    let active = true;
    void api({ action: 'recover', room }).then(data => {
      if (!active) return;
      const restored = data as RecoverablePlayer;
      if (restored.restored && restored.room === room) setRecoverable(restored);
    }).catch(() => {
      if (active) setRecoverable(null);
    }).finally(() => {
      if (active) setCheckedRecoveryRoom(room);
    });
    return () => { active = false; };
  }, [room, session]);

  useEffect(() => {
    if (session?.role !== 'host') return;
    let active = true;
    const origin = window.location.origin;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) {
      queueMicrotask(() => { if (active) setInviteOrigin(origin); });
    } else {
      fetch('/api/local-address').then(res => res.json()).then(data => { if (active) setInviteOrigin(data.origin || ''); }).catch(() => { if (active) setInviteOrigin(''); });
    }
    return () => { active = false; };
  }, [session?.role]);
  // Only host-reported YouTube PLAYING may arm STOP. Reports are serialized and
  // always use the latest player state, avoiding late requests after Play/Pause.
  const syncPlayback = useCallback((force = false) => {
    if (!session || !controlsPlayback) return;
    playbackSync.current = playbackSync.current.catch(() => {}).then(async () => {
      const latest = latestRoom.current;
      if (!latest || latest.id !== session.room || !['playing', 'openAnswer'].includes(latest.status)) return;
      const active = currentPlayback.current;
      if ((latest.playbackController ?? undefined) !== screenController) {
        if (active) {
          player.current?.pause();
          setPlayerMessage('Включите музыку кнопкой управления раундом.');
        }
        return;
      }
      const claimId = activeClaim.current ?? (!active ? latest.playbackClaimId ?? undefined : undefined);
      if ((latest.playbackClaimId ?? undefined) !== claimId) {
        if (active) player.current?.pause();
        return;
      }
      if (!force && latest.playbackActive === active) return;
      await api({ action: 'command', room: session.room,
        command: { type: 'playback', id: commandId(), songId: latest.song.id, active, controller: screenController, claimId } }, session.token, true);
      await refresh();
    }).catch(err => {
      if (currentPlayback.current) player.current?.pause();
      setPlayerMessage(err instanceof Error ? err.message : 'Не удалось синхронизировать воспроизведение');
      void refresh().catch(() => {});
    });
  }, [session, controlsPlayback, screenController, refresh, latestRoom]);
  useEffect(() => {
    if (!controlsPlayback || !activeStatus || !['playing', 'openAnswer'].includes(activeStatus) ||
      serverPlaying === playerIsPlaying) return;
    syncPlayback();
  }, [controlsPlayback, activeRoomId, activeSongId, activeStatus, serverPlaying, playerIsPlaying, syncPlayback]);
  useEffect(() => {
    if (controlsPlayback && otherScreenPlaying && playerIsPlaying) player.current?.pause();
  }, [controlsPlayback, otherScreenPlaying, playerIsPlaying]);
  // If the host goes offline, the lease expires and STOP is rejected server-side.
  useEffect(() => {
    if (!controlsPlayback || !['playing', 'openAnswer'].includes(state?.status ?? '') || !playerIsPlaying) return;
    const timer = window.setInterval(() => {
      if (currentPlayback.current) syncPlayback(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [controlsPlayback, state?.status, playerIsPlaying, syncPlayback]);
  useEffect(() => {
    if (controlsPlayback && (state?.status === 'buzzed' || state?.status === 'awaitingJudgment' ||
      state?.status === 'secondBuzzed' || state?.status === 'revealed' || state?.status === 'finished') && lastStatus.current !== state?.status) {
      player.current?.pause();
    }
    lastStatus.current = state?.status ?? '';
  }, [state?.status, controlsPlayback]);
  const requestRoundPlayback = useCallback(async (replay = false, fromSeconds?: number) => {
    const before = latestRoom.current;
    if (!session || !controlsPlayback || !screenController || !before ||
      !['playing', 'openAnswer'].includes(before.status) || playbackStarting.current) return;
    if (before.playbackActive && before.playbackController !== screenController) {
      setPlayerMessage('Музыка уже играет на другом экране.');
      return;
    }
    setPlayerMessage('');
    // If autoplay was blocked, retain the short server reservation so the
    // next explicit click can invoke YouTube synchronously with a user gesture.
    if (!before.playbackActive && before.playbackController === screenController &&
      activeClaim.current && before.playbackClaimId === activeClaim.current &&
      performance.now() < claimReadyUntil.current) {
      const started = replay ? player.current?.replay(fromSeconds) : player.current?.play(claimBudget.current);
      if (!started) setPlayerMessage('Плеер ещё загружается. Попробуйте через несколько секунд.');
      return;
    }
    playbackStarting.current = true;
    try {
      const reconcile = before.playbackController !== screenController ||
        before.playbackClaimId !== activeClaim.current;
      const claimId = commandId();
      const requestedAt = performance.now();
      await api({ action: 'command', room: session.room, command: {
        type: 'claimPlayback', id: claimId, songId: before.song.id, controller: screenController,
      } }, session.token, true);
      await refresh();
      const latest = latestRoom.current;
      if (!latest || latest.id !== before.id || latest.song.id !== before.song.id ||
        latest.status !== before.status || latest.playbackController !== screenController ||
        latest.playbackClaimId !== claimId) return;
      activeClaim.current = claimId;
      // Use a conservative client deadline measured from request start.
      claimReadyUntil.current = requestedAt + 7000;
      claimBudget.current = reconcile ? latest.remainingSeconds : undefined;
      const started = replay
        ? player.current?.replay(fromSeconds)
        : player.current?.play(claimBudget.current);
      if (!started) setPlayerMessage('Плеер ещё загружается. Попробуйте через несколько секунд.');
    } catch (error) {
      setPlayerMessage(error instanceof Error ? error.message : 'Не удалось включить музыку');
      await refresh().catch(() => {});
    } finally { playbackStarting.current = false; }
  }, [session, controlsPlayback, screenController, latestRoom, refresh]);
  useEffect(() => {
    if (!controlsPlayback || otherScreenPlaying || !activeStatus || !['playing', 'openAnswer'].includes(activeStatus) ||
      clipPending || autoPlaySong.current !== `${activeRoomId}:${activeSongId}` || !playerReady) return;
    autoPlaySong.current = null;
    setPlayerMessage('');
    void requestRoundPlayback();
  }, [controlsPlayback, otherScreenPlaying, activeRoomId, activeStatus, activeSongId, playerReady, clipPending, requestRoundPlayback]);

  async function beginAuctionRound() {
    if (!controlsPlayback || !state || !state.players.length || busy ||
      (state.status !== 'bidding' && !(state.status === 'selected' && state.skipAuction && !state.currentBid))) return;
    autoPlaySong.current = `${state.id}:${state.song.id}`;
    setHostTableKey(null);
    setPlayerMessage('');
    await command({ type: 'beginAuctionRound', songId: state.song.id, bidCommandId: state.currentBid?.commandId ?? null });
  }

  async function command(command: Record<string, unknown>, pauseOnFailure = false) {
    if (!session || !connected) return;
    setBusy(true); setError('');
    try {
      await api({ action: 'command', room: session.room, command: { ...command, id: commandId() } }, session.token, true);
      await refresh();
    } catch (err) {
      if (pauseOnFailure) player.current?.pause();
      if (err instanceof GameRequestError && ['beginAuctionRound','start','resume'].includes(String(command.type))) autoPlaySong.current = null;
      setError(err instanceof Error && err.name !== 'AbortError' ? err.message : 'Не получили ответ. Проверяем состояние комнаты.');
      await refresh().catch(() => {});
    } finally { setBusy(false); }
  }

  async function enableDisplayControls() {
    if (session?.role !== 'display' || busy) return;
    setBusy(true);
    setError('');
    try {
      let token: string | undefined;
      try {
        const saved = JSON.parse(localStorage.getItem('melody-session') ?? 'null') as Session | null;
        if (saved?.role === 'host' && saved.room === session.room && saved.token) {
          const response = await fetch('/api/game?room=' + encodeURIComponent(session.room), {
            cache: 'no-store', headers: { Authorization: 'Bearer ' + saved.token },
          });
          if (response.ok && (await response.json()).hostSong) token = saved.token;
        }
      } catch { /* The Google session can still authorize this screen. */ }
      if (!token) {
        const response = await fetch('/api/history', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resume', room: session.room }),
        });
        if (response.status === 401) {
          const result = await authClient.signIn.social({
            provider: 'google', callbackURL: '/?room=' + encodeURIComponent(session.room) + '&display=1',
          });
          if (result.error) throw new Error(result.error.message || 'Не удалось войти через Google');
          return;
        }
        if (!response.ok) throw new Error('Включить управление может владелец комнаты.');
        ({ token } = await response.json() as { token: string });
        if (!token) throw new Error('Не удалось получить доступ к управлению.');
      }
      setSession({ ...session, token });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось включить управление.');
    } finally {
      setBusy(false);
    }
  }

  function reloadPlayer() {
    if (!playbackKey || !state || clipPending) return;
    const localRemaining = player.current?.remainingSeconds();
    const remaining = localRemaining == null ? state.remainingSeconds : Math.min(localRemaining, state.remainingSeconds ?? localRemaining);
    player.current?.pause();
    autoPlaySong.current = null;
    setPlayerReady(false);
    setPlayerFailureKey(null);
    setPlayerMessage('');
    setPlayerReload(previous => ({ key: playbackKey, attempt: (previous?.attempt ?? 0) + 1, remaining }));
  }

  function skipWithoutScoring() {
    if (!state || !window.confirm('Пропустить эту песню и показать ответ? Счёт игроков не изменится.')) return;
    void command({ type: 'skip', songId: state.song.id, expectedStatus: state.status });
  }

  function playMusic() {
    if (otherScreenPlaying) { setPlayerMessage('Музыка уже играет на другом экране.'); return; }
    setPlayerMessage('');
    if (state && ['playing', 'openAnswer'].includes(state.status)) {
      void requestRoundPlayback();
    } else if (!player.current?.play()) {
      setPlayerMessage('Плеер ещё загружается. Попробуйте через несколько секунд.');
    }
  }
  function toggleMusic() {
    if (playerIsPlaying) player.current?.pause();
    else playMusic();
  }
  function replayMusic(fromSeconds?: number) {
    if (otherScreenPlaying) { setPlayerMessage('Музыка уже играет на другом экране.'); return; }
    setPlayerMessage('');
    if (state?.status === 'openAnswer') {
      void requestRoundPlayback(true, fromSeconds);
    } else if (!player.current?.replay(fromSeconds)) {
      setPlayerMessage('Не удалось повторить мелодию. Перезагрузите плеер.');
    }
  }
  function startWithMusic(type: 'start' | 'resume') {
    if (!state || !connected || otherScreenPlaying || !playerReady) return;
    setPlayerMessage('');
    autoPlaySong.current = `${state.id}:${state.song.id}`;
    void command({ type }, true);
  }
  const submitClip = useCallback(async (clip: PendingClip, reconcile: boolean) => {
    if (!session || !controlsPlayback || session.room !== clip.room || clipInFlight.current) return;
    clipInFlight.current = true;
    setClipSubmitting(true);
    setFailedClipId(null);
    setError('');
    try {
      // A lost response may mean the server already advanced. A retry uses
      // the same command id and never restarts the music.
      if (reconcile) await refresh();
      const active = latestRoom.current;
      if (active?.id !== clip.room || active.song.id !== clip.songId ||
        active.status !== 'playing' || !active.currentBid ||
        (active.playbackController ?? null) !== (clip.controller ?? null) ||
        (active.playbackClaimId ?? null) !== (clip.claimId ?? null)) return;
      await api({ action: 'command', room: clip.room,
        command: { type: 'expire', id: clip.id, songId: clip.songId, controller: clip.controller, claimId: clip.claimId } }, session.token, true);
      await refresh();
    } catch {
      setFailedClipId(clip.id);
      await refresh().catch(() => {});
    } finally {
      clipInFlight.current = false;
      setClipSubmitting(false);
    }
  }, [session, controlsPlayback, refresh, latestRoom]);

  const onClipExpired = useCallback(() => {
    const active = latestRoom.current;
    if (!session || !controlsPlayback || active?.id !== session.room || active.status !== 'playing' || !active.currentBid ||
      !screenController || active.playbackController !== screenController ||
      !activeClaim.current || active.playbackClaimId !== activeClaim.current) return;
    const clip = { id: commandId(), room: session.room, songId: active.song.id,
      controller: screenController, claimId: activeClaim.current };
    setPendingClip(clip);
    try { sessionStorage.setItem(pendingClipKey, JSON.stringify(clip)); } catch {}
    void submitClip(clip, false);
  }, [session, controlsPlayback, screenController, latestRoom, submitClip]);

  useEffect(() => {
    if (!clipPending && pendingClip && state?.id === pendingClip.room &&
      (state.song.id !== pendingClip.songId || state.status !== 'playing' ||
        (state.playbackController ?? null) !== (pendingClip.controller ?? null) ||
        (state.playbackClaimId ?? null) !== (pendingClip.claimId ?? null))) {
      try { sessionStorage.removeItem(pendingClipKey); } catch {}
    }
  }, [clipPending, pendingClip, state?.id, state?.song.id, state?.status, state?.playbackController, state?.playbackClaimId]);

  async function create() {
    setBusy(true); setError('');
    const payloadSongs = songs.map(({ draftId, hintRevision, hintEdited, hintSourceUrl, ...song }) => {
      void draftId; void hintRevision; void hintSourceUrl;
      // The room normalizer falls back to hints[0] when introHint is empty.
      // An organizer who deliberately cleared the field must get no hint.
      return hintEdited && !song.introHint?.trim() ? { ...song, hints: [] } : song;
    });
    try { const result = await api({ action: 'create', songs: payloadSongs, startingPoints }); enter({ ...result, role: 'host' }); }
    catch (err) { setError(err instanceof Error ? err.message : 'Ошибка'); }
    finally { setBusy(false); }
  }
  async function join() {
    if (!canJoin) return;
    setBusy(true); setError('');
    try { const result = await api({ action: 'join', room, name: name.trim() }); enter({ ...result, role: 'player' }); }
    catch (err) { setError(err instanceof Error ? err.message : 'Ошибка'); }
    finally { setBusy(false); }
  }
  async function redeemRecoveryCode() {
    if (!/^[A-Z0-9]{6}$/.test(room) || manualRecoveryCode.replace(/[\s-]/g, '').length !== 12) {
      setError('Введи код комнаты и личный код восстановления из 12 символов.');
      return;
    }
    setRedeemingRecovery(true);
    setError('');
    try {
      const result = await api({
        action: 'redeemRecovery', room: room.trim().toUpperCase(), code: manualRecoveryCode,
      }) as { room: string; playerId: string; token: string; recoveryCode: string };
      enter({
        room: result.room, playerId: result.playerId, token: result.token,
        role: 'player', recoveryCode: result.recoveryCode,
      });
      setManualRecoveryCode('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось восстановить доступ');
    } finally {
      setRedeemingRecovery(false);
    }
  }

  async function renewRecoveryCode() {
    if (!session || session.role !== 'player') return;
    setRecoveryBusy(true);
    setError('');
    try {
      const response = await api({
        action: 'issueRecovery', room: session.room,
      }, session.token) as { recoveryCode: string };
      const updated: Session = { ...session, recoveryCode: response.recoveryCode };
      localStorage.setItem('melody-session', JSON.stringify(updated));
      setSession(updated);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось создать код возврата');
    } finally {
      setRecoveryBusy(false);
    }
  }

  async function generate() {
    setBusy(true); setError(''); setGenerationError(null);
    const fingerprint=JSON.stringify([aiPrompt,aiCount]);
    if(generationAttempt.current?.fingerprint!==fingerprint)
      generationAttempt.current={fingerprint,id:crypto.randomUUID()};
    try {
      const res = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: aiPrompt, count: aiCount, operationId: generationAttempt.current.id }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if(res.status!==409)generationAttempt.current=null;
        setGenerationError({ message: typeof data?.error === 'string' ? data.error : 'Сервер не смог завершить генерацию. Попробуйте позже.' });
        return;
      }
      if (!Array.isArray(data?.songs) || !data.songs.length) {
        setGenerationError({ message: 'AI не вернул песни. Измените описание и попробуйте ещё раз.' });
        return;
      }
      const generated = (data.songs as { title: string; artist: string; youtubeId: string; category?: string; points?: number | null; hints?: string[]; videoTitle: string; channel: string; verification: 'verified' | 'unavailable' | 'missing' }[]).map(song => ({
        ...song, draftId: nextDraftId.current++, hintRevision: 0, candidateId: song.youtubeId,
        youtubeId: '', points: generatedSongPoints(song.points), category: song.category || 'Разное', hints: [],
      }));
      setSongs(generated);
      generationAttempt.current=null;
      setPreviewId('');
      void generateHints(generated);
    } catch { setGenerationError({ message: 'Не удалось получить подборку. Проверьте подключение и попробуйте ещё раз.' }); }
    finally { setBusy(false); }
  }

  function canGenerateHint(song: DraftSong) {
    return !!(song.title.trim() && song.artist.trim() && song.category.trim());
  }

  async function generateHints(drafts: DraftSong[]) {
    if (hintInFlight.current) return;
    const requested = drafts.filter(song => canGenerateHint(song) && !song.introHint?.trim());
    if (!requested.length || requested.length > 30) return;

    hintInFlight.current = true;
    const targets = new Map(requested.map(song => [song.draftId, song.hintRevision]));
    setHintRun({ targets, finished: false });
    let error: string | undefined;
    try {
      await requestHints({ songs: requested.map(({ title, artist, category }) => ({ title, artist, category })) }, batch => {
        const byDraftId = new Map(batch.flatMap(result => {
          const draft = requested[result.index];
          const text = result.hints.length === 1 ? result.hints[0].trim() : '';
          return draft && text ? [[draft.draftId, { text, sourceUrl: result.sourceUrl }] as const] : [];
        }));
        setSongs(current => current.map(song => {
          const result = byDraftId.get(song.draftId);
          if (!result || targets.get(song.draftId) !== song.hintRevision) return song;
          return {
            ...song, hints: [result.text], hintSourceUrl: result.sourceUrl,
            // Typing or deliberately clearing the field is a manual choice.
            introHint: song.hintEdited || song.introHint?.trim() ? song.introHint : result.text,
          };
        }));
      });
    } catch (cause) {
      // A transport or authorization error is not an unverified fact. Keep
      // any drafts already streamed and explain the error near the picker.
      error = cause instanceof Error ? cause.message : 'Не удалось получить подсказки.';
    } finally {
      hintInFlight.current = false;
      setHintRun({ targets, finished: true, error });
    }
  }

  function editSong(draftId: number, patch: Partial<Pick<DraftSong, 'title' | 'artist' | 'category' | 'youtubeId' | 'points' | 'introHint' | 'hintEdited'>>) {
    setSongs(current => current.map(song => {
      if (song.draftId !== draftId) return song;
      const changedIdentity = (patch.title !== undefined && patch.title !== song.title) ||
        (patch.artist !== undefined && patch.artist !== song.artist) ||
        (patch.category !== undefined && patch.category !== song.category);
      const next = { ...song, ...patch };
      if (!changedIdentity) return next;
      return {
        ...next, hintRevision: song.hintRevision + 1, hints: [], hintSourceUrl: undefined,
        introHint: !song.hintEdited && song.introHint === song.hints[0] ? '' : next.introHint,
      };
    }));
  }

  function addDraftSong() {
    const draft = emptySong(nextDraftId.current++);
    setSongs(current => [...current, draft]);
  }

  const hintCandidates = songs.filter(song => canGenerateHint(song) && !song.introHint?.trim() && song.hints.length === 0);
  const hintBusy = hintRun !== null && !hintRun.finished;
  const trackedSongs = hintRun ? songs.filter(song => hintRun.targets.get(song.draftId) === song.hintRevision) : [];
  const hintReady = trackedSongs.filter(song => song.hints.length === 1 || song.introHint?.trim()).length;
  const hintsStillPending = hintBusy && hintReady < trackedSongs.length;

  const clearInvite = () => {
    setInvitedRoom('');
    setUseDifferentCode(false);
    setCheckedRecoveryRoom('');
    setRoom('');
    setRecoverable(null);
    setError('');
  };
  const stop = () => {
    setPlayerTableOpen(false);
    setHostTableKey(null);
    clearInvite();
    if (session?.role !== 'display') localStorage.removeItem('melody-session');
    activeClaim.current = undefined;
    claimReadyUntil.current = 0;
    setSession(null);
    resetRoom();
    window.history.replaceState(null, '', '/');
  };
  const winner = state?.players.find(p => p.id === state.winnerId);
  const roundWinner = state?.players.find(p => p.id === state.roundResult?.playerId);
  const bidLeader = state?.players.find(p => p.id === state.currentBid?.playerId);
  const share = inviteOrigin && session ? `${inviteOrigin}/?room=${encodeURIComponent(session.room)}` : '';
  const invalidAiCount = !Number.isInteger(aiCount) || aiCount < 1 || aiCount > 30;
  const playerReadyToView = session?.role === 'player' && !!state && !roomMissing;
  const playerAuction = playerReadyToView && state.auctionEnabled &&
    (state.status === 'bidding' || state.status === 'selected') && !playerTableOpen;
  const shortEntry = !session && !!invitedRoom;
  const validRoom = /^[A-Z0-9]{6}$/.test(room);
  const checkingRecovery = !session && validRoom && checkedRecoveryRoom !== room;
  const returning = recoverable?.room === room ? recoverable : null;
  const canJoin = validRoom && !!name.trim() && !busy && !redeemingRecovery && !checkingRecovery && !returning;
  const switchEntryCode = () => {
    setUseDifferentCode(!useDifferentCode);
    setRoom(useDifferentCode ? invitedRoom : '');
    setCheckedRecoveryRoom('');
    setRecoverable(null);
    setError('');
  };
  const playerName = state?.players.find(person => person.id === session?.playerId)?.name;
  const displayPath = session ? `/?room=${encodeURIComponent(session.room)}&display=1` : '';
  const adjustmentPlayer = controlsDisplay ? scorePlayerId : awardTo;

  async function shareDisplay() {
    if (session?.role !== 'host') return;
    const url = new URL(displayPath, inviteOrigin || window.location.origin).href;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: `Melody · Комната ${session.room}`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopiedDisplayRoom(session.room);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setError('Не удалось поделиться. Скопируйте адрес ссылки «Открыть экран для телевизора».');
    }
  }

  const recoveryByCode = (
    <details className="room-recover-by-code">
      <summary>{shortEntry ? 'Вернуться по коду восстановления' : 'Есть личный код восстановления?'}</summary>
      <p className="muted">Если приватная вкладка закрылась или ты сменил телефон, введи код, который сохранил во время игры.</p>
      <label>Личный код восстановления
        <input autoComplete="off" autoCapitalize="characters" spellCheck={false}
          maxLength={18} placeholder="XXXX-XXXX-XXXX"
          value={manualRecoveryCode}
          onChange={event => setManualRecoveryCode(event.target.value.toUpperCase())} />
      </label>
      <button className="secondary"
        disabled={redeemingRecovery || busy || manualRecoveryCode.replace(/[\s-]/g, '').length !== 12 || !/^[A-Z0-9]{6}$/.test(room)}
        onClick={() => void redeemRecoveryCode()}>
        {redeemingRecovery ? 'Восстанавливаем место…' : 'Вернуться по коду'}
      </button>
    </details>
  );
  const joinPanel = (
    <section className={`panel${shortEntry ? ' invite-entry__card' : ''}`}>
      <span className="eyebrow">{shortEntry ? (useDifferentCode ? 'ВХОД В ИГРУ' : `КОМНАТА ${invitedRoom}`) : 'ДЛЯ ИГРОКОВ'}</span>
      <h2>{shortEntry ? 'Войти в игру' : 'Присоединиться'}</h2>
      {returning && <div className="restore-room-card" role="status">
        <span className="restore-room-card__label">ТВОЁ МЕСТО СОХРАНЕНО</span>
        <strong>С возвращением, {returning.name}!</strong>
        <p>Комната {returning.room} · {returning.score} очков</p>
        <button type="button" disabled={busy || redeemingRecovery} onClick={() => enter({
          room: returning.room, token: returning.token,
          playerId: returning.playerId, role: 'player',
        })}>Вернуться в игру</button>
      </div>}
      {checkingRecovery && !returning && <p className="muted restore-room-checking" role="status">
        Проверяем, осталось ли твоё место в комнате…
      </p>}
      <form onSubmit={event => { event.preventDefault(); void join(); }}>
        {(!shortEntry || useDifferentCode) && <label>Код комнаты
          <input value={room} onChange={event => {
            const nextRoom = event.target.value.toUpperCase();
            if (nextRoom === room) return;
            setRoom(nextRoom);
            setCheckedRecoveryRoom('');
            setRecoverable(null);
          }} autoCapitalize="characters" spellCheck={false} maxLength={6} placeholder="Например, A1B2C3" />
        </label>}
        {!(shortEntry && returning) && <>
          <label>Твоё имя
            <input value={name} onChange={event => setName(event.target.value)} autoComplete="nickname" maxLength={40} placeholder="Как тебя зовут?" />
          </label>
          <button type="submit" disabled={!canJoin}>{shortEntry ? 'Войти' : 'Войти как новый игрок'}</button>
        </>}
      </form>
      {returning && !shortEntry && <p className="hint">Ты уже участник этой комнаты. Вернись, чтобы сохранить свой счёт и ставки.</p>}
      {!shortEntry && recoveryByCode}
    </section>
  );
  const roundStatus = session && state && (
    <div className="status" role={session.role === 'display' ? 'status' : undefined}>
      {clipPending ? 'Фрагмент закончился' : state.status === 'lobby' ? (state.auctionEnabled ? (state.skipAuction ? 'Выберите песню без торгов' : 'Выберите песню для аукциона') : 'Ждём игроков')
        : state.status === 'bidding' ? 'Торги открыты — делайте ставки!'
        : state.status === 'selected' ? (state.skipAuction && !state.currentBid ? 'Раунд без торгов — ведущий готовит музыку' : 'Торги закрыты — ведущий готовит музыку')
        : state.status === 'playing' ? (state.playbackActive ? 'Играет выбранный фрагмент' : 'Фрагмент на паузе — ведущий может включить музыку')
        : state.status === 'awaitingJudgment' ? (session.role === 'display'
          ? `${bidLeader?.name ?? 'Победитель торгов'} отвечает`
          : 'Фрагмент окончен. Ведущий оценивает ответ победителя торгов')
        : state.status === 'openAnswer' ? (state.currentBid ? 'Второй шанс: другие участники могут остановить мелодию, пока она звучит' : 'Раунд без торгов: кто первым нажмёт «Ответить», пока звучит музыка')
        : session.role === 'display' && ['buzzed', 'secondBuzzed'].includes(state.status) ? `STOP · ${winner?.name ?? 'Игрок'} отвечает`
        : state.status === 'secondBuzzed' ? `${winner?.name ?? 'Игрок'} отвечает`
        : state.status === 'buzzed' ? `${winner?.name ?? 'Игрок'} нажал первым!`
        : state.status === 'revealed' || state.status === 'finished'
          ? `${session.role === 'display' && roundWinner ? `Верно · ${roundWinner.name} · ` : ''}${state.song.artist} — ${state.song.title}`
          : 'Игра завершена'}
    </div>
  );
  const scoreEditor = state && (
    <section className="panel" id="host-score-editor">
      <span className="eyebrow">КОРРЕКТИРОВКА</span>
      <h2>Изменить счёт</h2>
      <select aria-label="Игрок для изменения счёта" value={adjustmentPlayer}
        onChange={event => (controlsDisplay ? setScorePlayerId : setAwardTo)(event.target.value)}>
        <option value="">Выбрать игрока</option>
        {state.players.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
      <input aria-label="Изменение баллов" type="number" step={1} value={adjustment}
        onChange={event => setAdjustment(event.target.value)} />
      {controlsDisplay && <p className="hint">Введите 10, чтобы добавить 10 очков, или -10, чтобы снять 10 очков.</p>}
      <button className="secondary"
        disabled={busy || !connected || !adjustmentPlayer || (controlsDisplay && (!Number.isSafeInteger(scoreDelta) || scoreDelta === 0))}
        onClick={() => void command({ type: 'adjust', playerId: adjustmentPlayer, delta: scoreDelta, reason: 'Ручная корректировка ведущим' })}>
        Применить
      </button>
    </section>
  );
  return <main className={`shell${session?.role === 'player' ? ' player-shell' : ''}${playerAuction ? ' player-shell--auction' : ''}${shortEntry ? ' invite-shell' : ''}${session?.role === 'display' ? ' display-shell' : ''}`}>
    <header>
      {shortEntry
        ? <Link href="/" className="brand" onNavigate={clearInvite}><span className="brand-icon">♫</span> melody<span className="brand-dot">.</span></Link>
        : <div className="brand"><span className="brand-icon">♫</span> melody<span className="brand-dot">.</span></div>}
      {shortEntry ? <span className="eyebrow invite-shell__label">ПРИГЛАШЕНИЕ</span> : <>
        <span className="tag">ИГРА ДЛЯ СВОИХ</span>
        <a className="display-link admin-link" href="/admin#my-rooms">Мои комнаты</a>
        {session?.role !== 'player' && <a className="display-link profile-link" href="/profile">Моя статистика</a>}
      </>}
      {session?.role === 'display' && state &&
        <button type="button" className="secondary display-score-button" onClick={() => {
          setError('');
          displayScoreDialog.current?.showModal();
        }}>Счёт</button>}
      {playerReadyToView && <button type="button" className="player-shell__view-toggle" onClick={() => setPlayerTableOpen(open => !open)}>
        {playerTableOpen ? '← К игре' : 'Таблица →'}
      </button>}
      {session?.role === 'player'
        ? <PlayerMenu name={playerName ?? 'Игрок'} room={session.room}
            confirmExit={!roomMissing && (!state || (state.status !== 'lobby' && state.status !== 'finished'))} onExit={stop} />
        : session && <button className="text-button" onClick={stop}>Выйти</button>}
    </header>
    {error && !hostAuction && <div className="notice" role="alert">{error}</div>}

    {!session ? shortEntry ? <div className="invite-entry">
        {joinPanel}
        <button type="button" className="invite-entry__switch" disabled={busy || redeemingRecovery} onClick={switchEntryCode}>
          {useDifferentCode ? 'Вернуться к приглашению' : 'Ввести другой код'}
        </button>
        {recoveryByCode}
      </div> : <div className="home-grid"><section className="intro"><div className="eyebrow">МУЗЫКА · ДРУЗЬЯ · АЗАРТ</div><h1>Узнал мелодию?<br/><em>Жми первым.</em></h1><p>Соберите свою компанию, включите любимые песни и проверьте, кто узнает хит с первых нот.</p><div className="vinyl" aria-hidden="true"><div>♫</div></div></section>
      <div className="stack">{joinPanel}
      <section className="panel"><span className="eyebrow">ДЛЯ ВЕДУЩЕГО</span><h2>Создать игру</h2><p className="muted">Добавь песни и назначь баллы за правильный ответ.</p>
      <div className="ai-box"><div className="ai-heading">✦ Подборка с AI</div><p className="muted">Опиши вечеринку — AI найдёт песни и ссылки, а YouTube проверит видео одним запросом.</p><label>Какую музыку подбираем?<textarea value={aiPrompt} onChange={e => setAiPrompt(e.target.value)} maxLength={500} placeholder="Например: танцевальные хиты 2000-х для вечеринки" /></label><label>Количество песен<input type="number" min="1" max="30" value={aiCount || ''} aria-invalid={invalidAiCount} aria-describedby={invalidAiCount ? 'ai-count-error' : undefined} onChange={e => setAiCount(Number(e.target.value))} /></label>{invalidAiCount && <p id="ai-count-error" className="field-error" role="alert">Можно выбрать от 1 до 30 песен.</p>}<button className="secondary" disabled={busy || hintBusy || aiPrompt.trim().length < 5 || invalidAiCount} onClick={generate}>{busy ? 'Ищем и проверяем…' : '✦ Сгенерировать подборку'}</button><ErrorToast message={generationError ? "Не удалось создать подборку. " + generationError.message : null} /><p className="hint">Генерация заменит текущий список. Проверь каждую песню и выбери видео перед игрой.</p>
        <ErrorToast message={hintRun?.error ? hintRun.error + (hintReady > 0 && !hintRun.error.includes('Готовые подсказки сохранены') ? ' Готовые подсказки сохранены.' : '') : null} />
        {(generationError?.message.includes('Недостаточно кредитов')||hintRun?.error?.includes('Недостаточно кредитов'))&&
          <p><Link className="search-link" href="/billing" target="_blank" rel="noopener noreferrer">Пополнить AI-кредиты</Link></p>}
        {hintRun && !hintRun.error && trackedSongs.length > 0 && <p role="status">{hintBusy
          ? `Подбираем подсказки: ${hintReady} из ${trackedSongs.length}`
          : hintReady === trackedSongs.length
            ? `Подсказки готовы: ${hintReady} из ${trackedSongs.length}`
            : `Готово подсказок: ${hintReady} из ${trackedSongs.length}. Недостающие можно повторить в карточках песен.`}</p>}
      </div>
      {songs.map((song, index) => <div className="song-form" key={song.draftId}><div className="song-head"><strong>Песня {index + 1}</strong>{songs.length > 1 && <button className="text-button" onClick={() => setSongs(current => current.filter(item => item.draftId !== song.draftId))}>Убрать</button>}</div>{(['title', 'artist', 'youtubeId'] as const).map(field => <input aria-label={`${field === 'title' ? 'Название песни' : field === 'artist' ? 'Исполнитель' : 'YouTube ID'} ${index+1}`} key={field} placeholder={{ title: 'Название песни', artist: 'Исполнитель', youtubeId: 'YouTube ID (11 символов)' }[field]} value={song[field]} onChange={e => editSong(song.draftId, { [field]: e.target.value })} />)}
      {song.verification === 'verified' && song.candidateId && <div className="video-result"><span className="verified">✓ YouTube: доступно для встраивания</span><strong>{song.videoTitle}</strong><span className="muted">{song.channel}</span><button className="secondary" onClick={() => setPreviewId(previewId === song.candidateId ? '' : song.candidateId || '')}>{previewId === song.candidateId ? 'Закрыть предпросмотр' : 'Посмотреть видео'}</button>{previewId === song.candidateId && <div className="video"><iframe title={`Предпросмотр ${song.videoTitle}`} src={`https://www.youtube.com/embed/${song.candidateId}`} allow="encrypted-media; picture-in-picture" allowFullScreen /></div>}<a className="search-link" target="_blank" rel="noreferrer" href={`https://www.youtube.com/watch?v=${song.candidateId}`}>Открыть на YouTube</a><button className="secondary" onClick={() => editSong(song.draftId, { youtubeId: song.candidateId })}>{song.youtubeId === song.candidateId ? '✓ Видео выбрано' : 'Выбрать это видео'}</button><span className="hint">Проверь, что это нужная версия и она воспроизводится в твоём регионе.</span></div>}
      {song.verification === 'missing' && <p className="hint">GPT не нашёл подтверждённое подходящее видео. Найди его вручную.</p>}
      {song.verification === 'unavailable' && <p className="hint">Не удалось проверить видео в YouTube. Попробуй позже или добавь его вручную.</p>}
      {song.title && <a className="search-link" target="_blank" rel="noreferrer" href={`https://www.youtube.com/results?search_query=${encodeURIComponent(song.artist + ' ' + song.title)}`}>Найти видео на YouTube</a>}
      <label>Категория<input maxLength={60} value={song.category} onChange={e => editSong(song.draftId, { category: e.target.value })} placeholder="Например, Поп, Рок, 2000-е" /></label>
      <div className="hint-editor"><h3>Предыгровая подсказка</h3>
        {song.hints.length === 1 && song.introHint !== song.hints[0] && <div className="hint-editor-suggestion">
          <p>Подсказка AI: {song.hints[0]}</p>
          <HintSourceLink url={song.hintSourceUrl} />
          <button type="button" className="secondary" disabled={busy}
            onClick={() => editSong(song.draftId, { introHint: song.hints[0], hintEdited: true })}>Использовать подсказку AI</button>
        </div>}
        <textarea maxLength={220} aria-label={`Предыгровая подсказка к песне ${index+1}`}
          value={song.introHint ?? ''} placeholder="Напиши подсказку или сгенерируй её"
          onChange={e => editSong(song.draftId, { introHint: e.target.value, hintEdited: true })} />
        {song.hints.length === 1 && song.introHint === song.hints[0] && <HintSourceLink url={song.hintSourceUrl} />}
        {!song.introHint?.trim() && song.hints.length === 0 && canGenerateHint(song) &&
          <button type="button" className="secondary" disabled={busy || hintBusy} onClick={() => void generateHints([song])}>
            {hintBusy && hintRun.targets.get(song.draftId) === song.hintRevision
              ? 'Подбираем подсказку…' : hintRun?.targets.get(song.draftId) === song.hintRevision
                ? 'Повторить поиск подсказки' : 'Найти подсказку'}</button>}
      </div>
      <label>Баллы<input type="number" min="0" max="100000" value={song.points} onChange={e => editSong(song.draftId, { points: Number(e.target.value) })} /></label></div>)}<button className="secondary" onClick={addDraftSong}>+ Добавить песню</button><button className="secondary" disabled={busy || hintBusy || hintCandidates.length === 0 || hintCandidates.length > 30} onClick={() => void generateHints(hintCandidates)}>✦ Найти недостающие подсказки</button><label>Начальные очки каждому игроку
          <input type="number" min="1" max="100000" step="1" inputMode="numeric"
            value={startingPoints} onChange={e => setStartingPoints(Number(e.target.value))} />
        </label>
        {hintsStillPending && <p className="hint">Если создать комнату сейчас, подсказки, которые ещё ищутся, в неё не попадут.</p>}
        <button disabled={busy || !Number.isSafeInteger(startingPoints) || startingPoints < 1 || startingPoints > 100000}
          onClick={create}>{hintsStillPending ? 'Создать комнату без оставшихся подсказок' : 'Создать комнату'}</button></section></div></div>
      : roomMissing ? <div className="panel room-connecting">
          <h2>Комната больше недоступна</h2>
          <p className="muted">Возможно, ведущий удалил комнату. Подключение остановлено.</p>
          <button onClick={stop}>Выйти из комнаты</button>
          {session.role === 'host' && <a className="display-link" href="/admin#my-rooms">Мои комнаты</a>}
        </div>
      : !state ? <div className="panel room-connecting">
          <h2>Подключаемся к комнате {session.room}…</h2>
          <p className="muted">Твой игровой прогресс хранится на сервере. Если соединение прервалось, можно повторить подключение.</p>
          <button className="secondary" onClick={() => void refresh().catch(() => setError('Не удалось подключиться. Проверь интернет или код комнаты.'))}>
            Повторить подключение
          </button>
        </div>
      : session.role === 'player'
        ? <PlayerScreen showTable={playerTableOpen} onShowTable={setPlayerTableOpen} state={state} playerId={session.playerId ?? ''} room={session.room} connected={connected} connectionStatus={connectionStatus} onReconnect={refresh} busy={busy}
            onBuzz={() => command({ type: 'buzz', songId: state.song.id })}
            onChoose={songId => command({ type: 'choose', songId })}
            onBid={(points,seconds) => command({ type: 'bid', songId: state.song.id, points, seconds })}
            recoveryCode={session.recoveryCode}
            recoveryBusy={recoveryBusy}
            onRefreshRecovery={() => void renewRecoveryCode()} />
        : <div className={`game-grid${hostAuction ? ' host-auction-grid' : ''}${session.role === 'display' ? ' display-game' : ''}`}><section className={`panel main-panel${hostAuction ? ' host-auction-console' : ''}`}><div className="host-round-header"><div className="game-top"><div><span className="eyebrow">КОМНАТА {session.room}</span><h1>{session.role === 'host' ? 'Пульт ведущего' : session.role === 'display' ? 'Играем!' : `Привет, ${state.players.find(p => p.id === session.playerId)?.name ?? 'игрок'}!`}</h1></div><ConnectionStatus status={connectionStatus} onReconnect={refresh} /></div><p className="muted">Раунд {state.round} из {state.totalRounds} · {hostAuction ? `номинал ${state.song.points}` : `${state.song.availablePoints ?? state.song.points} баллов`}</p>
        <div className="host-auction-toolbar">
        {hostAuction && <nav className="host-view-toggle" aria-label="Вид аукциона">
          <button type="button" className={hostTableOpen ? 'secondary' : ''} aria-pressed={!hostTableOpen} onClick={() => setHostTableKey(null)}>Аукцион</button>
          <button type="button" className={hostTableOpen ? '' : 'secondary'} aria-pressed={hostTableOpen} onClick={() => setHostTableKey(tableKey)}>Таблица</button>
        </nav>}
        {controlsPlayback && state.auctionEnabled && state.status !== 'finished' &&
          <label className="host-auction-setting">
            <input type="checkbox" aria-label="Играть без аукциона" checked={state.skipAuction === true} disabled={busy || !connected}
              onChange={e => { setHostTableKey(null); void command({ type: 'setSkipAuction', enabled: e.target.checked }); }} />
            <span className="host-auction-setting__full">Играть без аукциона</span>
            <span className="host-auction-setting__short" aria-hidden="true">Без торгов</span>
          </label>}
        </div>
        </div>
        {session.role === 'display' && roundStatus}
        {hostTableOpen && <section className="host-table-pane" aria-label="Таблица лидеров">
          <HostRanking players={state.players} bidLeaderId={state.currentBid?.playerId} />
        </section>}
        <div className={hostTableOpen ? 'host-round-body host-round-body--table' : 'host-round-body'}
          tabIndex={session.role === 'display' ? 0 : undefined}
          aria-label={session.role === 'display' ? 'Плеер и детали раунда' : undefined}>
        {session.role === 'host' && state.hostSong && ['awaitingJudgment','secondBuzzed'].includes(state.status) &&
          <div className="host-song host-private-answer"><span className="eyebrow">ТОЛЬКО ДЛЯ ВЕДУЩЕГО</span><strong>{state.hostSong.title}</strong><span>{state.hostSong.artist}</span></div>}
        {controlsPlayback && state.hostSong?.youtubeId && (!clipPending || controlsDisplay) &&
          (!state.auctionEnabled || tvAwaitingJudgment ||
            ['selected','playing','openAnswer','secondBuzzed','revealed','finished'].includes(state.status)) && <>
          {session.role === 'host' && state.status !== 'secondBuzzed' && <div className="host-song">
            <strong>{state.hostSong.title}</strong>
            <span>{state.hostSong.artist} · {state.hostSong.points} баллов · начало {state.hostSong.startSeconds ?? 0} сек.</span>
          </div>}
          <div hidden={playerFailed}>
          <HostPlayer ref={player} key={`${playbackKey}:${activeReload?.attempt ?? 0}`} videoId={state.hostSong.youtubeId}
            concealVideo={session.role === 'display' && !['revealed', 'finished'].includes(state.status)}
            songKey={playbackSongKey!} savedPosition={savedPosition} fallbackPosition={fallbackPosition}
            startSeconds={state.hostSong.startSeconds ?? 0}
            listenSeconds={state.auctionEnabled && (tvAwaitingJudgment || ['selected','playing'].includes(state.status))
              ? state.currentBid?.seconds : undefined}
            initialRemainingSeconds={activeReload ? activeReload.remaining : state.remainingSeconds}
            onExpired={onClipExpired}
            onReady={setPlayerReady} onPlaybackChange={handlePlaybackChange}
            onPlaybackBlocked={playbackBlocked} onError={playbackError} />
          </div>{(playerFailed || playerMessage) && <p className="notice" role="status">{playerFailed ? 'Музыка не загрузилась. Комната и ставка сохранены. Попробуйте перезагрузить плеер.' : playerMessage}</p>}</>}
        {session.role !== 'display' && roundStatus}
        {['revealed','finished'].includes(state.status) &&
          <RoundResult song={state.song} result={state.roundResult} players={state.players} />}
        {!clipPending && state.auctionEnabled && ['bidding','selected','playing','openAnswer'].includes(state.status) &&
          (state.currentBid || ['bidding','selected'].includes(state.status)) && <AuctionSummary
          bid={state.currentBid} players={state.players} category={state.song.category ?? 'Разное'}
          nominal={state.song.points} introHint={state.introHint} host={controlsPlayback}
          withoutAuction={state.status === 'selected' && state.skipAuction && !state.currentBid} />}
        {!clipPending && state.auctionEnabled && state.status === 'playing' && <p className="auction-timer">
          Время: {Math.max(0, Math.ceil(state.remainingSeconds ?? state.currentBid?.seconds ?? 0))} с ·
          Отвечает {bidLeader?.name ?? 'участник'}
        </p>}
        {(state.revealedHints?.length ?? 0) > 0 && <div className="host-hints">{state.revealedHints?.map((hint,i) => <p key={i}>💡 {hint}</p>)}</div>}
        {controlsPlayback && !state.auctionEnabled && state.status === 'playing' && (state.hostSong?.hints?.length ?? 0) > 0 && <div className="host-hints"><strong>Подсказки</strong><button className="secondary" disabled={busy || (controlsDisplay && !connected) || (state.hintLevel ?? 0) >= (state.hostSong?.hints?.length ?? 0)} onClick={() => command({ type: 'hint' })}>💡 Показать следующую подсказку</button><p>После подсказок за правильный ответ начисляется меньше очков.</p></div>}
        {(state.status === 'lobby' ||
          (state.status === 'revealed' && (!state.auctionEnabled || state.choiceOpen !== false)) ||
          (!state.auctionEnabled && state.status === 'selected')) &&
          <section className="host-board"><h2>{session.role === 'host' ? 'Выбор следующей песни' : 'Игровое поле'}</h2><SongBoard songs={state.board ?? []} disabled={busy || !connected} onChoose={controlsPlayback ? songId => command({ type: 'choose', songId }) : undefined} />{session.role === 'host' && state.status === 'revealed' && state.chooserId && <p className="muted">Право выбора у: {state.players.find(p => p.id === state.chooserId)?.name ?? 'игрока'}. Ведущий может выбрать вместо него.</p>}</section>}
        {(managesAuction || (controlsPlayback && state.status === 'selected' && state.skipAuction)) && !state.currentBid &&
          <details className="host-board host-alternate-song"><summary>Выбрать другую песню</summary>
            <SongBoard songs={state.board ?? []} disabled={busy || !connected} onChoose={songId => command({ type: 'choose', songId })} />
          </details>}
        </div>

        {session.role === 'display' && !controlsDisplay && <div className="actions">
          <button className="secondary" disabled={busy || !connected} onClick={() => void enableDisplayControls()}>
            {busy ? 'Проверяем доступ…' : 'Включить управление на ТВ'}
          </button>
        </div>}
        {controlsPlayback && <div className="actions" aria-label={controlsDisplay ? 'Управление на ТВ' : undefined}>
          {otherScreenPlaying && <p className="muted" role="status">Музыка играет на другом экране.</p>}
          {managesAuction && <>
            {hostAuction && error && <p className="host-auction-error" role="alert">{error}</p>}
            {bidLeader && <p className="host-sticky-bid host-controls-note">{bidLeader.name} · {state.currentBid?.points} очков · {state.currentBid?.seconds} с</p>}
            {state.players.length === 0 && <p className="host-controls-note">Для начала нужен хотя бы один игрок.</p>}
            <button disabled={busy || !connected || !state.players.length} onClick={() => void beginAuctionRound()}>
              {state.currentBid ? 'Закрыть торги и включить фрагмент' : 'Начать раунд без торгов'}
            </button>
            {!state.currentBid && <button className="secondary" disabled={busy || !connected}
              onClick={() => { setHostTableKey(null); void command({ type: 'cancelBidding', songId: state.song.id }); }}>Отменить торги</button>}
          </>}
          {state.auctionEnabled && state.status === 'selected' && <>
            {state.skipAuction && !state.currentBid
              ? <button disabled={busy || !connected || state.players.length === 0} onClick={() => void beginAuctionRound()}>▶ Включить мелодию без торгов</button>
              : <button disabled={busy || !connected || state.players.length === 0} onClick={() => {
                autoPlaySong.current = `${state.id}:${state.song.id}`;
                void command({ type: 'start' });
              }}>Включить фрагмент</button>}
            <button className="secondary" disabled={busy || !connected} onClick={skipWithoutScoring}>Пропустить без начисления</button>
          </>}
          {!state.auctionEnabled && ['lobby','selected'].includes(state.status) && <>
            <button disabled={busy || !connected || state.players.length === 0 || !playerReady}
              onClick={() => startWithMusic('start')}>Начать игру и слушать</button>
            {state.players.length === 0 && <p className="muted">Для начала нужен хотя бы один игрок.</p>}
          </>}
          {clipPending && pendingClip && <>
            <p className="host-controls-note" role="status">
              {failedClipId === pendingClip.id ? 'Переход не подтвердился. Попробуйте ещё раз: музыка не запустится повторно.' :
                'Фрагмент закончился. Повторно включать музыку не нужно.'}
            </p>
            <button disabled={clipSubmitting || busy || !connected} onClick={() => void submitClip(pendingClip, true)}>
              {clipSubmitting ? 'Проверяем состояние…' : 'Перейти к оценке'}
            </button>
          </>}
          {!clipPending && state.status === 'playing' && <>
            {!playerFailed && <>
              <button disabled={!playerReady || busy || otherScreenPlaying || (!connected && !playerIsPlaying)} onClick={toggleMusic}>
                {playerIsPlaying ? '⏸ Пауза' : hasPlayed ? '▶ Продолжить' : state.auctionEnabled ? '▶ Включить фрагмент' : '▶ Включить мелодию'}
              </button>
            </>}
            <button className="secondary" disabled={busy || !connected} onClick={state.auctionEnabled ? skipWithoutScoring : () => command({ type: 'skip' })}>
              {state.auctionEnabled ? 'Пропустить без начисления' : 'Пропустить песню'}
            </button>
          </>}
          {!clipPending && playerFailed && ['selected','playing','openAnswer','lobby','revealed','finished'].includes(state.status) &&
            <button className="host-reload" disabled={busy || !connected} onClick={reloadPlayer}>Перезагрузить плеер</button>}
          {!clipPending && !playerFailed && playerReady && !playerIsPlaying && ['playing','openAnswer'].includes(state.status) &&
            <details className="host-other-actions"><summary>Проблема с музыкой?</summary>
              <button className="secondary" disabled={busy || !connected} onClick={reloadPlayer}>Перезагрузить плеер</button>
            </details>}
          {state.auctionEnabled && state.status === 'awaitingJudgment' && <>
            {!controlsDisplay && <p className="host-controls-note">
              {bidLeader?.name ?? 'Победитель торгов'} называет ответ.
            </p>}
            <button disabled={busy || !connected} onClick={() => command({ type: 'judge', correct: true })}>
              ✓ Верно · +{state.currentBid?.points ?? state.song.points}
            </button>
            <button className="secondary" disabled={busy || !connected} onClick={() => command({ type: 'judge', correct: false })}>
              ✕ Неверно · −{state.currentBid?.points ?? state.song.points}
            </button>
            <details className="host-other-actions"><summary>Ещё</summary>
              <button className="secondary" disabled={busy || !connected} onClick={skipWithoutScoring}>Завершить без оценки</button>
            </details>
          </>}
          {state.auctionEnabled && state.status === 'openAnswer' && <>
            {!playerFailed && <>
              <button disabled={!playerReady || busy || otherScreenPlaying || (!connected && !playerIsPlaying)} onClick={toggleMusic}>
                {playerIsPlaying ? '⏸ Пауза' : `▶ ${continuationLabel}`}
              </button>
              <details className="host-other-actions"><summary>Управление музыкой</summary>
                <button className="secondary" disabled={!playerReady || busy || !connected} onClick={() => replayMusic()}>↺ С начала фрагмента</button>
              </details>
            </>}
            <button className="secondary" disabled={busy || !connected} onClick={skipWithoutScoring}>Пропустить без начисления</button>
          </>}
          {state.auctionEnabled && state.status === 'secondBuzzed' && <>
            {!controlsDisplay && <p className="host-controls-note">{winner?.name ?? 'Игрок'} отвечает. Музыка на паузе.</p>}
            <button disabled={busy || !connected} onClick={() => command({ type: 'judge', correct: true })}>
              ✓ Верно · +{state.song.points}
            </button>
            <button className="secondary" disabled={busy || !connected} onClick={() => command({ type: 'judge', correct: false })}>
              ✕ Неверно · −{state.song.points}
            </button>
            <details className="host-other-actions"><summary>Ещё</summary>
              <button className="secondary" disabled={busy || !connected} onClick={skipWithoutScoring}>Завершить без оценки</button>
            </details>
          </>}
          {!state.auctionEnabled && state.status === 'buzzed' && <>
            <select aria-label="Кому начислить баллы" value={awardTo} onChange={e => setAwardTo(e.target.value)}>
              <option value="">Баллы первому игроку</option>
              {state.players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button disabled={busy || !connected} onClick={() => command({ type: 'judge', correct: true, ...(awardTo ? { playerId: awardTo } : {}) })}>
              ✓ Верно · +{state.song.availablePoints ?? state.song.points}
            </button>
            <button className="secondary" disabled={busy || !connected} onClick={() => command({ type: 'judge', correct: false })}>✕ Неверно</button>
            {!controlsDisplay && <button className="secondary" disabled={busy || !connected || !playerReady} onClick={() => startWithMusic('resume')}>▶ Продолжить</button>}
            <button className="secondary" disabled={busy || !connected} onClick={() => command({ type: 'skip' })}>Пропустить</button>
          </>}
          {['revealed','finished'].includes(state.status) && <>
            {!playerFailed && <>
              <button disabled={!playerReady || busy} onClick={toggleMusic}>{playerIsPlaying ? '⏸ Пауза' : `▶ ${continuationLabel}`}</button>
              <button className="secondary" disabled={!playerReady || busy} onClick={() => replayMusic(0)}>↺ С начала песни</button>
            </>}
          </>}
          {state.status === 'revealed' && <>
            {state.auctionEnabled && state.choiceOpen === false &&
              <button disabled={busy || !connected} onClick={() => command({ type: 'allowChoice' })}>
                Перейти к выбору следующей песни
              </button>}
            {(!state.auctionEnabled || state.choiceOpen !== false) &&
              <button className="secondary" disabled={busy || !connected} onClick={() => command({ type: 'next' })}>
                Следующая песня по порядку
              </button>}
          </>}
        </div>}
      </section><aside className="stack"><section className="panel host-side-ranking"><span className="eyebrow">УЧАСТНИКИ</span><h2>Таблица лидеров</h2>{state.players.length === 0 ? <p className="muted">Пока никого нет. Поделитесь кодом комнаты.</p> : [...state.players].sort((a,b) => b.score-a.score).map((p,i) => <div className="score" key={p.id}><span className="rank">{i+1}</span><strong>{p.name}</strong><b>{p.score}</b></div>)}</section>{session.role === 'host' && <section className="panel"><span className="eyebrow">ПРИГЛАШЕНИЕ</span><h2>{session.room}</h2>{share ? <><p className="muted">Игроки сканируют QR-код и вводят своё имя.</p><div className="invite-qr"><QRCodeSVG value={share} size={180} marginSize={2} title="QR-код для входа в комнату" /></div><p className="invite-address">{share}</p><button className="secondary" onClick={() => { if (!navigator.clipboard) { setError('Скопируйте адрес приглашения вручную.'); return; } void navigator.clipboard.writeText(share).catch(() => setError('Не удалось скопировать ссылку')); }}>Скопировать ссылку</button></> : <p className="muted">Не удалось определить адрес для телефона. Подключите компьютер к Wi-Fi и обновите страницу.</p>}<a className="display-link" target="_blank" rel="noreferrer" href={displayPath}>Открыть экран для телевизора</a>
        <button className="secondary" onClick={() => void shareDisplay()}>Поделиться экраном ТВ</button>
        {copiedDisplayRoom === session.room && <p className="hint" role="status">Ссылка на экран ТВ скопирована.</p>}
      </section>}
        {session.role === 'host' && scoreEditor}
      </aside>
      {session.role === 'display' && <dialog ref={displayScoreDialog} className="display-score-dialog" aria-labelledby="display-score-title">
        <div className="display-score-dialog__header">
          <h2 id="display-score-title">Счёт игроков</h2>
          <button type="button" className="secondary" onClick={() => displayScoreDialog.current?.close()}>Закрыть</button>
        </div>
        {error && <p className="notice" role="alert">{error}</p>}
        <div className={controlsDisplay ? 'display-score-dialog__body display-score-dialog__body--editable' : 'display-score-dialog__body'}>
          <div className="display-score-dialog__ranking" tabIndex={0} aria-label="Таблица лидеров">
            <HostRanking players={state.players} bidLeaderId={state.currentBid?.playerId} />
          </div>
          {controlsDisplay && scoreEditor}
        </div>
      </dialog>}
    </div>}
  </main>;
}
