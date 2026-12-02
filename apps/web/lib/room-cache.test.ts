import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, type Game } from './game.ts';
import { observeRoomClock, projectRoomSnapshot, publicRoomSnapshot, roomCacheTag } from './room-cache.ts';

const now = 1_800_000_000_000;
function playing(): Game {
  const game = createGame('ABC123', [{
    id: 'song', title: 'Secret title', artist: 'Secret artist',
    youtubeId: 'abcdefghijk', points: 10,
  }]);
  return { ...game, status: 'playing', currentBid: {
    playerId: 'one', songId: 'song', points: 10, seconds: 20, commandId: 'bid',
  }, playbackActive: true, playbackConfirmedAt: new Date(now - 9_000).toISOString(),
  playbackSegmentStartedAt: new Date(now - 10_000).toISOString(), playbackElapsedMs: 0 };
}

test('cached public snapshot excludes private song information and has a room-specific tag', () => {
  const snapshot = publicRoomSnapshot(playing(), now);
  const encoded = JSON.stringify(snapshot);
  for (const secret of ['Secret title', 'Secret artist', 'abcdefghijk', 'identityHashes', 'recoveryCredentials', 'hostSong']) {
    assert.equal(encoded.includes(secret), false);
  }
  assert.notEqual(roomCacheTag('ABC123'), roomCacheTag('XYZ789'));
});

test('cached playback counts down locally and stops advancing when the lease expires', () => {
  const snapshot = publicRoomSnapshot(playing(), now);
  assert.equal(snapshot.remainingSeconds, 10);
  assert.equal(projectRoomSnapshot(snapshot, 1500).remainingSeconds, 8.5);
  assert.equal(projectRoomSnapshot(snapshot, 2999).playbackActive, true);
  assert.equal(projectRoomSnapshot(snapshot, 3000).playbackActive, false);
  assert.equal(projectRoomSnapshot(snapshot, 9000).remainingSeconds, 7);
});

test('repeated CDN hits advance the same clock even when Age is unchanged', () => {
  const snapshot = publicRoomSnapshot(playing(), now);
  const first = observeRoomClock(snapshot, '1', 100);
  const second = observeRoomClock(snapshot, '1', 600, first);
  assert.equal(second.elapsedMs, 1500);
  assert.equal(observeRoomClock(snapshot, '2', 700, second).elapsedMs, 2000);
  const next = publicRoomSnapshot(playing(), now + 100);
  assert.equal(observeRoomClock(next, '0', 800, second).elapsedMs, 0);
});

test('second chance remains active until lease expiry even when the auction timer is zero', () => {
  const game = playing();
  game.status = 'openAnswer';
  game.currentBid!.seconds = 2;
  const snapshot = publicRoomSnapshot(game, now);
  assert.equal(snapshot.remainingSeconds, 0);
  assert.equal(projectRoomSnapshot(snapshot, 2000).playbackActive, true);
  assert.equal(projectRoomSnapshot(snapshot, 3000).playbackActive, false);
});

test('paused playback does not count down', () => {
  const game = playing();
  game.playbackActive = false;
  game.playbackElapsedMs = 5000;
  const snapshot = publicRoomSnapshot(game, now);
  assert.equal(projectRoomSnapshot(snapshot, 3000).remainingSeconds, 15);
  assert.equal(projectRoomSnapshot(snapshot, 3000).playbackActive, false);
});
