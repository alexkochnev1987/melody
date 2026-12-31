import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, publicGame, type Game, type Command } from './game.ts';
import { directDatabaseUrl } from './room-realtime-config.ts';
import { applyRoomMessage, createRoomPatch, decodeRoomMessage, encodeRoomNotification, projectPlayback, roomSnapshot } from './game-realtime.ts';

const room = 'ABC123';
const songs = [
  { id: 'a', title: 'Secret A', artist: 'Hidden A', youtubeId: 'abcdefghijk', points: 10, category: 'Pop' },
  { id: 'b', title: 'Secret B', artist: 'Hidden B', youtubeId: '12345678901', points: 20, category: 'Rock' },
];
const run = (g: Game, command: Command) => applyCommand(g, command);
const initial = () => run(run(createGame(room, songs), { type: 'join', id: 'join1', playerId: 'p1', name: 'One' }),
  { type: 'join', id: 'join2', playerId: 'p2', name: 'Two' });
const clock = 1_800_000_000_000;

test('every auction transition reconstructs the exact public snapshot without private data', () => {
  let game = initial();
  let state = roomSnapshot(game, clock);
  const commands: Command[] = [
    { type: 'choose', id: 'choose', songId: 'a' },
    { type: 'bid', id: 'bid1', playerId: 'p1', songId: 'a', points: 10, seconds: 10 },
    { type: 'bid', id: 'bid2', playerId: 'p2', songId: 'a', points: 20, seconds: 9 },
    { type: 'closeBidding', id: 'close' },
    { type: 'start', id: 'start' },
    { type: 'playback', id: 'play', songId: 'a', active: true },
    { type: 'expire', id: 'expire', songId: 'a' },
    { type: 'judge', id: 'wrong', correct: false },
    { type: 'playback', id: 'play2', songId: 'a', active: true },
    { type: 'buzz', id: 'buzz', playerId: 'p1', songId: 'a' },
    { type: 'judge', id: 'right', correct: true },
    { type: 'allowChoice', id: 'allow' },
    { type: 'choose', id: 'next', songId: 'b', playerId: 'p1' },
  ];
  for (const command of commands) {
    const next = run(game, command);
    const now = Date.now();
    const patch = createRoomPatch(game, next, now);
    const wire = encodeRoomNotification(patch);
    assert.ok(!wire.includes('abcdefghijk') && !wire.includes('12345678901') && !wire.includes('recoveryCredentials'));
    if (!['revealed','finished'].includes(next.status)) assert.ok(!wire.includes('Secret B') && !wire.includes('Secret A'));
    const result = applyRoomMessage(state, patch);
    assert.equal(result.kind, 'applied');
    if (result.kind !== 'applied') throw new Error('Expected applied');
    state = result.state;
    assert.deepEqual(state, roomSnapshot(next, now), command.type);
    game = next;
  }
});

test('one score change sends one player, not the board or all participants', () => {
  const game = initial();
  const next = run(game, { type: 'adjust', id: 'adjust', playerId: 'p1', delta: 10, reason: 'test' });
  const patch = createRoomPatch(game, next, clock);
  assert.deepEqual(patch.changes, { teamsEditable: false });
  assert.equal(patch.players?.length, 1);
  assert.equal(patch.players?.[0].score, 310);
  assert.equal(patch.board, undefined);
  assert.equal(patch.bids, undefined);
  assert.equal(applyRoomMessage(roomSnapshot(next, clock), patch).kind, 'ignored');
  assert.equal(applyRoomMessage(roomSnapshot(game, clock), { ...patch, from: patch.from + 1, revision: patch.revision + 1 }).kind, 'resync');
  assert.equal(applyRoomMessage(roomSnapshot(game, clock), { ...patch, room: 'XYZ123' }).kind, 'ignored');
});

test('clock projection matches server logic across pause, expiry and second chance', () => {
  let game = { ...initial(), status: 'playing' as Game['status'], currentBid: { playerId: 'p1', songId: 'a', points: 10, seconds: 20, commandId: 'bid' },
    playbackActive: true, playbackSegmentStartedAt: new Date(clock - 10_000).toISOString(),
    playbackConfirmedAt: new Date(clock - 9_000).toISOString(), playbackElapsedMs: 0 };
  const snapshot = roomSnapshot(game, clock);
  assert.equal(projectPlayback(snapshot, clock + 1500).remainingSeconds, 8.5);
  assert.equal(projectPlayback(snapshot, clock + 3000).playbackActive, false);
  assert.equal(projectPlayback(snapshot, clock + 9000).remainingSeconds, 7);
  game = { ...game, status: 'openAnswer', currentBid: { ...game.currentBid, seconds: 2 } };
  assert.equal(projectPlayback(roomSnapshot(game, clock), clock + 2000).playbackActive, true);
  assert.equal(projectPlayback(roomSnapshot(game, clock), clock + 3000).playbackActive, false);
  assert.equal(roomSnapshot(game, clock).status, publicGame(game).status);
});

test('large Unicode notifications use a small resync signal', () => {
  const game = initial();
  const next = run(game, { type: 'adjust', id: 'adjust', playerId: 'p1', delta: 1, reason: 'test' });
  const patch = createRoomPatch(game, next, clock);
  patch.changes.introHint = '🎵'.repeat(3000);
  const wire = encodeRoomNotification(patch);
  assert.deepEqual(decodeRoomMessage(wire), { type: 'resync', room, revision: next.revision });
  assert.equal(decodeRoomMessage('{bad'), null);
});
test('new song clears the old private host song and duplicate commands are ignored', () => {
  const game = initial();
  const next = run(game, { type: 'choose', id: 'pick', songId: 'b' });
  const state = { ...roomSnapshot(game, clock), hostSong: songs[0] };
  const result = applyRoomMessage(state, createRoomPatch(game, next, clock));
  assert.equal(result.kind, 'applied');
  if (result.kind === 'applied') assert.equal(result.state.hostSong, undefined);
  assert.equal(run(next, { type: 'choose', id: 'pick', songId: 'b' }), next);
});

test('joining, bid append, board changes and legacy buzzer remain incremental', () => {
  const before = initial();
  const joined = run(before, { type: 'join', id: 'join3', playerId: 'p3', name: 'Three' });
  assert.equal(createRoomPatch(before, joined).players?.length, 1);
  const selected = run(joined, { type: 'choose', id: 'select', songId: 'b' });
  assert.equal(createRoomPatch(joined, selected).board?.length, 1);
  const bid = run(selected, { type: 'bid', id: 'bid', songId: 'b', playerId: 'p3', points: 20, seconds: 5 });
  const patch = createRoomPatch(selected, bid);
  assert.equal(patch.bids?.length, 1);
  assert.equal(patch.changes.bidHistory, undefined);
  const legacy: Game = { ...before, auctionEnabled: false };
  const started = run(legacy, { type: 'start', id: 'start' });
  const playing = run(started, { type: 'playback', id: 'play', songId: 'a', active: true });
  const buzzed = run(playing, { type: 'buzz', id: 'buzz', songId: 'a', playerId: 'p1' });
  const time = Date.now();
  const result = applyRoomMessage(roomSnapshot(playing, time), createRoomPatch(playing, buzzed, time));
  assert.deepEqual(result, { kind: 'applied', state: roomSnapshot(buzzed, time) });
});

test('direct Neon URL uses the same database and branch without a pooler', () => {
  const writer = 'postgresql://writer:secret@ep-test-pooler.example.com/db?sslmode=require';
  const direct = 'postgresql://listener:secret@ep-test.example.com/db?sslmode=require';
  assert.equal(directDatabaseUrl({ DATABASE_URL: writer, DATABASE_URL_UNPOOLED: direct }), direct);
  assert.equal(directDatabaseUrl({ DATABASE_URL: writer }), undefined);
  assert.equal(directDatabaseUrl({ DATABASE_URL: writer, DATABASE_URL_UNPOOLED: writer }), undefined);
  assert.equal(directDatabaseUrl({ DATABASE_URL: writer, DATABASE_URL_UNPOOLED: direct.replace('/db?', '/other?') }), undefined);
  assert.equal(directDatabaseUrl({ DATABASE_URL: writer, DATABASE_URL_UNPOOLED: direct.replace('ep-test.', 'ep-other.') }), undefined);
  assert.equal(directDatabaseUrl({ DATABASE_URL: writer, DATABASE_URL_UNPOOLED: 'invalid' }), undefined);
});

test('cancelling an auction broadcasts the room setting and removes cancelled bids', () => {
  const selected = run(initial(), { type: 'choose', id: 'choose', songId: 'a' });
  const before = run(selected, { type: 'bid', id: 'bid', playerId: 'p1', songId: 'a', points: 10, seconds: 7 });
  const after = run(before, { type: 'setSkipAuction', id: 'skip-auction', enabled: true });
  const patch = createRoomPatch(before, after, clock);
  assert.equal(patch.changes.skipAuction, true);
  assert.equal(patch.changes.currentBid, null);
  assert.deepEqual(patch.changes.bidHistory, []);
  assert.deepEqual(applyRoomMessage(roomSnapshot(before, clock), patch), { kind: 'applied', state: roomSnapshot(after, clock) });
});
