import { publicGame, PLAYBACK_LEASE_MS, type Game, type Song } from './game';

export type PlaybackClock = {
  active: boolean;
  elapsedMs: number;
  startedAt: number | null;
  confirmedAt: number | null;
};

const epoch = (value?: string) => {
  const ms = Date.parse(value ?? '');
  return Number.isFinite(ms) ? ms : null;
};

/** Only stable, public fields are diffed. Derived clock values never enter a patch. */
export function roomData(game: Game) {
  const { playbackActive, remainingSeconds, ...data } = publicGame(game);
  // Keep the existing REST shape while removing the transient fields from deltas.
  void playbackActive;
  void remainingSeconds;
  return {
    ...data,
    clock: {
      active: game.playbackActive === true,
      elapsedMs: game.playbackElapsedMs ?? 0,
      startedAt: epoch(game.playbackSegmentStartedAt),
      confirmedAt: epoch(game.playbackConfirmedAt),
    } satisfies PlaybackClock,
  };
}

export type RoomData = ReturnType<typeof roomData>;
export type RoomState = RoomData & {
  playbackActive: boolean;
  remainingSeconds: number | null;
  serverNow: number;
  hostSong?: Song;
};

export function projectPlayback(data: RoomData, now: number) {
  const { clock } = data;
  const leaseEnd = clock.confirmedAt == null ? 0 : clock.confirmedAt + PLAYBACK_LEASE_MS;
  const used = clock.elapsedMs + (clock.active && clock.startedAt != null && clock.confirmedAt != null
    ? Math.max(0, Math.min(now, leaseEnd) - clock.startedAt) : 0);
  const remainingSeconds = data.auctionEnabled && data.currentBid
    ? Math.max(0, data.currentBid.seconds - used / 1000) : null;
  const playbackActive = clock.active && clock.confirmedAt != null &&
    clock.confirmedAt <= now && now < leaseEnd &&
    (data.status === 'openAnswer' || remainingSeconds == null || remainingSeconds > 0);
  return { playbackActive, remainingSeconds };
}

export function roomSnapshot(game: Game, now = Date.now()): RoomState {
  const data = roomData(game);
  return { ...data, ...projectPlayback(data, now), serverNow: now };
}

type Fields = Partial<Omit<RoomData, 'id' | 'revision'>>;
export type RoomPatch = {
  type: 'patch';
  room: string;
  from: number;
  revision: number;
  serverNow: number;
  changes: Fields;
  players?: RoomData['players'];
  board?: RoomData['board'];
  bids?: RoomData['bidHistory'];
};
export type RoomMessage = RoomPatch | { type: 'resync'; room: string; revision: number };
export type SocketMessage = RoomMessage | { type: 'ready' | 'heartbeat' };

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function changedRows<T extends { id: string }>(before: T[], after: T[]): T[] {
  const old = new Map(before.map(row => [row.id, row]));
  return after.filter(row => !equal(old.get(row.id), row));
}
function mergeRows<T extends { id: string }>(before: T[], updates: T[]): T[] {
  const byId = new Map(before.map(row => [row.id, row]));
  for (const row of updates) byId.set(row.id, row);
  return [...byId.values()];
}
const hasSameOrder = <T extends { id: string }>(a: T[], b: T[]) =>
  a.length <= b.length && a.every((row, i) => row.id === b[i].id);

export function createRoomPatch(before: Game, after: Game, now = Date.now()): RoomPatch {
  const a = roomData(before), b = roomData(after);
  const { id, revision, players, board, bidHistory, ...fields } = b;
  const changes = Object.fromEntries(Object.entries(fields)
    .filter(([key, value]) => !equal(a[key as keyof RoomData], value))) as Fields;
  const patch: RoomPatch = { type: 'patch', room: id, from: a.revision, revision, serverNow: now, changes };
  if (hasSameOrder(a.players, players)) {
    const updates = changedRows(a.players, players);
    if (updates.length) patch.players = updates;
  } else changes.players = players;
  if (hasSameOrder(a.board, board)) {
    const updates = changedRows(a.board, board);
    if (updates.length) patch.board = updates;
  } else changes.board = board;
  if (a.bidHistory.length <= bidHistory.length &&
      a.bidHistory.every((bid, i) => equal(bid, bidHistory[i]))) {
    const append = bidHistory.slice(a.bidHistory.length);
    if (append.length) patch.bids = append;
  } else changes.bidHistory = bidHistory;
  return patch;
}

export type PatchResult =
  | { kind: 'ignored' | 'resync' }
  | { kind: 'applied'; state: RoomState };

export function applyRoomMessage(state: RoomState, message: RoomMessage): PatchResult {
  if (message.room !== state.id || message.revision <= state.revision) return { kind: 'ignored' };
  if (message.type === 'resync' || message.from !== state.revision ||
      message.revision !== message.from + 1) return { kind: 'resync' };
  const next = { ...state, ...message.changes, revision: message.revision, serverNow: message.serverNow };
  if (message.players) next.players = mergeRows(next.players, message.players);
  if (message.board) next.board = mergeRows(next.board, message.board);
  if (message.bids) next.bidHistory = [...next.bidHistory, ...message.bids];
  // Never keep a private song associated with a different public song.
  if (next.hostSong && next.hostSong.id !== next.song.id) delete next.hostSong;
  return { kind: 'applied', state: { ...next, ...projectPlayback(next, message.serverNow) } };
}

/** PostgreSQL NOTIFY accepts fewer than 8000 bytes. A large patch is a resync signal. */
export function encodeRoomNotification(patch: RoomPatch): string {
  const json = JSON.stringify(patch);
  return new TextEncoder().encode(json).length < 7900 ? json :
    JSON.stringify({ type: 'resync', room: patch.room, revision: patch.revision } satisfies RoomMessage);
}

export function decodeRoomMessage(raw: string): SocketMessage | null {
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    if (value.type === 'ready' || value.type === 'heartbeat') return { type: value.type };
    if (!/^[A-Z0-9]{6}$/.test(value.room) || !Number.isSafeInteger(value.revision) || value.revision < 0) return null;
    if (value.type === 'resync') return { type: 'resync', room: value.room, revision: value.revision };
    if (value.type === 'patch' && Number.isSafeInteger(value.from) && Number.isFinite(value.serverNow) &&
        value.changes && typeof value.changes === 'object' && !Array.isArray(value.changes)) return value as RoomPatch;
    return null;
  } catch { return null; }
}
