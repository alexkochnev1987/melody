import { publicGame, PLAYBACK_LEASE_MS, type Game } from './game';

export const ROOM_CACHE_TTL_SECONDS = 5;
export const roomCacheTag = (room: string) => `melody-room-public:${room}`;

export function publicRoomSnapshot(game: Game, now = Date.now()) {
  const snapshot = publicGame(game, now);
  const confirmed = Date.parse(game.playbackConfirmedAt ?? '');
  const leaseMs = snapshot.playbackActive && Number.isFinite(confirmed)
    ? Math.max(0, confirmed + PLAYBACK_LEASE_MS - now) : 0;
  // Open answer permits playback even after the auction's original clip expires.
  const activeMs = game.status !== 'openAnswer' && snapshot.remainingSeconds != null
    ? Math.min(leaseMs, snapshot.remainingSeconds * 1000) : leaseMs;
  return { ...snapshot, clock: { sampledAt: now, leaseMs, activeMs } };
}

export type PublicRoomSnapshot = ReturnType<typeof publicRoomSnapshot>;
export type ClockObservation = { room: string; sampledAt: number; observedAt: number; elapsedMs: number };

/** Age is supplied by the CDN. A monotonic local clock avoids countdown resets
 * on repeated hits to the same snapshot and does not depend on device wall time. */
export function observeRoomClock(snapshot: PublicRoomSnapshot, age: string | null,
  observedAt: number, previous?: ClockObservation): ClockObservation {
  const seconds = Number(age);
  const ageMs = Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : 0;
  const same = previous?.room === snapshot.id && previous.sampledAt === snapshot.clock.sampledAt;
  const elapsedMs = same
    ? Math.max(ageMs, previous.elapsedMs + Math.max(0, observedAt - previous.observedAt))
    : ageMs;
  return { room: snapshot.id, sampledAt: snapshot.clock.sampledAt, observedAt, elapsedMs };
}

/** Recompute the public, time-dependent fields from an immutable cached sample. */
export function projectRoomSnapshot(snapshot: PublicRoomSnapshot, elapsedMs: number) {
  const elapsed = Math.max(0, elapsedMs);
  const { clock } = snapshot;
  return {
    ...snapshot,
    playbackActive: snapshot.playbackActive && elapsed < clock.activeMs,
    remainingSeconds: snapshot.remainingSeconds == null ? null :
      Math.max(0, snapshot.remainingSeconds - Math.min(elapsed, clock.leaseMs) / 1000),
  };
}
