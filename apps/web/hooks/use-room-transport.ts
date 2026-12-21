'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { applyRoomMessage, decodeRoomMessage, projectPlayback, type RoomMessage, type RoomState } from '@/lib/game-realtime';

type Session = { room: string; token: string; role: 'host' | 'player' | 'display' };
type Controller = { refresh: () => Promise<void>; close: () => void };
const MAX_BUFFER = 64;
const POLL = { host: 300, display: 300, player: 500 };

export function useRoomTransport(session: Session | null) {
  const [state, setState] = useState<RoomState | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'reconnecting' | 'offline'>('connected');
  const connected = connectionStatus === 'connected';
  const [roomMissing, setRoomMissing] = useState(false);
  const latestRoom = useRef<RoomState | null>(null);
  const controller = useRef<Controller | null>(null);
  const room = session?.room, token = session?.token, role = session?.role;

  const refresh = useCallback(async () => { await controller.current?.refresh(); }, []);
  const reset = useCallback(() => {
    controller.current?.close();
    latestRoom.current = null;
    setState(null);
    setConnectionStatus('connected');
    setRoomMissing(false);
  }, []);

  useEffect(() => {
    if (!room || !role) return;
    let active = true;
    let socket: WebSocket | null = null;
    let live = false, syncing = false;
    let attempts = 0, retryAt = 0, lastMessage = 0;
    let buffer: RoomMessage[] = [];
    let snapshot: RoomState | null = null;
    let clockBase = 0, observedAt = 0;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();
    const now = () => clockBase + Math.max(0, performance.now() - observedAt);

    function render() {
      if (!active || !snapshot) return;
      const next = snapshot.clock ? { ...snapshot, ...projectPlayback(snapshot, now()) } : snapshot;
      latestRoom.current = next;
      setState(next);
    }
    function accept(next: RoomState) {
      if (!active || next.id !== room) return;
      if (snapshot && (next.revision < snapshot.revision ||
          (next.revision === snapshot.revision && next.serverNow < snapshot.serverNow))) return;
      clockBase = snapshot ? Math.max(now(), next.serverNow) : next.serverNow;
      observedAt = performance.now();
      snapshot = next;
      render();
    }

    async function load() {
      if (!active) return;
      // Use the broadly supported AbortController API: older mobile browsers
      // must retain polling even without AbortSignal.any()/timeout().
      const request = new AbortController();
      const cancel = () => request.abort();
      abort.signal.addEventListener('abort', cancel, { once: true });
      const timeout = setTimeout(cancel, 8000);
      try {
        const res = await fetch('/api/game?room=' + encodeURIComponent(room!), {
          cache: 'no-store', signal: request.signal,
          headers: token ? { Authorization: 'Bearer ' + token } : {},
        });
        if (res.status === 404 && active) {
          close();
          latestRoom.current = null;
          setState(null);
          setConnectionStatus('offline');
          setRoomMissing(true);
          return;
        }
        if (!res.ok) throw new Error('Не удалось получить состояние');
        const next = await res.json() as RoomState;
        if (!active) return;
        // A rollback or mixed deployment can briefly return the older REST shape.
        if (!Number.isFinite(next.serverNow)) next.serverNow = Date.now();
        // Never allow a delayed response to replace a newer snapshot.
        if (next.id !== room || (snapshot && (next.revision < snapshot.revision ||
            (next.revision === snapshot.revision && next.serverNow < snapshot.serverNow)))) return;
        accept(next);
        if (!syncing) setConnectionStatus('connected');
      } finally {
        clearTimeout(timeout);
        abort.signal.removeEventListener('abort', cancel);
      }
    }

    function disconnect(candidate: WebSocket) {
      if (socket !== candidate) return;
      socket = null;
      live = false;
      syncing = false;
      buffer = [];
      if (active) setConnectionStatus('reconnecting');
      const delay = Math.min(30_000, 250 * 2 ** Math.min(attempts++, 7));
      retryAt = performance.now() + Math.min(30_000, delay * (0.8 + Math.random() * 0.4));
      candidate.close();
    }

    function apply(event: RoomMessage): boolean {
      if (!snapshot?.clock) return false;
      const result = applyRoomMessage(snapshot, event);
      if (result.kind === 'ignored') return true;
      if (result.kind !== 'applied') return false;
      // Clients controlling playback need the private song from authenticated REST.
      if ((role === 'host' || (role === 'display' && token)) &&
          result.state.hostSong?.id !== result.state.song.id) return false;
      accept(result.state);
      return true;
    }

    async function synchronize(candidate: WebSocket, first?: RoomMessage) {
      if (!active || socket !== candidate || syncing) return;
      syncing = true;
      live = false;
      buffer = first ? [first] : [];
      setConnectionStatus('reconnecting');
      try {
        // Keep unresolved deltas across retries. A stale REST result must never
        // discard the revision watermark and falsely report a healthy stream.
        for (let pass = 0; pass < 3; pass++) {
          await load();
          if (!active || socket !== candidate) return;
          if (!snapshot?.clock) { disconnect(candidate); return; }
          const pending = buffer;
          buffer = [];
          const gap = pending.findIndex(event => !apply(event));
          if (gap === -1) {
            live = true;
            syncing = false;
            attempts = 0;
            setConnectionStatus('connected');
            return;
          }
          buffer = pending.slice(gap);
        }
        disconnect(candidate);
      } catch {
        if (active && socket === candidate) disconnect(candidate);
      }
    }

    function connect() {
      if (!active || socket || performance.now() < retryAt) return;
      const url = new URL('/api/game/ws', window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('room', room!);
      let candidate: WebSocket;
      try { candidate = new WebSocket(url); } catch {
        retryAt = performance.now() + 30_000;
        return;
      }
      socket = candidate;
      lastMessage = performance.now();
      candidate.onmessage = event => {
        if (!active || socket !== candidate || typeof event.data !== 'string') return;
        const message = decodeRoomMessage(event.data);
        if (!message) { disconnect(candidate); return; }
        lastMessage = performance.now();
        if (message.type === 'heartbeat') return;
        if (message.type === 'ready') { void synchronize(candidate); return; }
        if (!('room' in message) || message.room !== room) return;
        if (syncing) {
          if (buffer.length >= MAX_BUFFER) disconnect(candidate);
          else buffer.push(message);
        } else if (live) {
          try { if (!apply(message)) void synchronize(candidate, message); }
          catch { disconnect(candidate); }
        }
      };
      candidate.onerror = () => disconnect(candidate);
      candidate.onclose = () => disconnect(candidate);
    }

    async function poll() {
      if (!active) return;
      if (socket && performance.now() - lastMessage > (live || syncing ? 25_000 : 8_000)) disconnect(socket);
      if (!live && !syncing) {
        try {
          await load();
        } catch { if (active) setConnectionStatus('offline'); }
      }
      if (!active) return;
      connect();
      pollTimer = setTimeout(poll, live ? 1000 : POLL[role!]);
    }

    const ticker = setInterval(() => {
      if (!snapshot?.clock) return;
      const projected = projectPlayback(snapshot, now());
      if (latestRoom.current?.playbackActive !== projected.playbackActive ||
          Math.ceil(latestRoom.current?.remainingSeconds ?? -1) !== Math.ceil(projected.remainingSeconds ?? -1)) render();
    }, 100);
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !active) return;
      if (socket && live && performance.now() - lastMessage <= 25_000) void synchronize(socket);
      else if (socket && live) disconnect(socket);
      else void load().catch(() => { if (active) setConnectionStatus('offline'); });
    };
    const close = () => {
      active = false;
      abort.abort();
      clearTimeout(pollTimer);
      clearInterval(ticker);
      document.removeEventListener('visibilitychange', onVisible);
      const old = socket;
      socket = null;
      old?.close();
    };
    controller.current = { refresh: load, close };
    document.addEventListener('visibilitychange', onVisible);
    queueMicrotask(() => {
      if (!active) return;
      latestRoom.current = null;
      setState(null);
      setRoomMissing(false);
      setConnectionStatus('reconnecting');
      void poll();
    });
    return () => {
      close();
      controller.current = null;
    };
  }, [room, role, token]);

  return { state, connected, connectionStatus, latestRoom, refresh, reset, roomMissing };
}
