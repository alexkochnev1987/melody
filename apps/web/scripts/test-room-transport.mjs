import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const room = 'ABC123';
const player = { id: 'player-1', name: 'Test player', score: 300 };
const session = { room, token: 'test-token', role: 'player', playerId: player.id };
const makeSnapshot = (revision, score) => ({
  id: room, revision, status: 'lobby', auctionEnabled: true, startingPoints: 300,
  currentBid: null, bidHistory: [], roundResult: null, choiceOpen: true,
  round: 1, totalRounds: 1, players: [{ ...player, score }], winnerId: null,
  chooserId: null, blockedPlayerIds: [], playbackActive: false, remainingSeconds: null,
  board: [{ id: 'song-1', category: 'Pop', points: 10, played: false, selected: false }],
  hintLevel: 0, revealedHints: [], introHint: null,
  song: { id: 'song-1', points: 10, availablePoints: 10, category: 'Pop' },
  clock: { active: false, elapsedMs: 0, startedAt: null, confirmedAt: null },
  serverNow: Date.now(),
});
const patch = (from, revision, score) => JSON.stringify({
  type: 'patch', room, from, revision, serverNow: Date.now(), changes: {},
  players: [{ ...player, score }],
});
async function until(predicate, description) {
  for (let i = 0; i < 80; i++) {
    if (predicate()) return;
    await sleep(100);
  }
  assert.fail(description);
}

export async function testRoomTransport(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 393, height: 844 }, isMobile: true, hasTouch: true });
  let revision = 40, score = 300, gets = 0, autoReady = true, staleResponses = 0, legacy = false, offline = false;
  const sockets = [];
  try {
    await page.addInitScript(saved => {
      // Simulate older Safari/Android browsers that do not implement these helpers.
      Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
      Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true });
      localStorage.setItem('melody-session', JSON.stringify(saved));
    }, session);
    await page.route('**/api/game?room=ABC123', route => {
      gets++;
      if (offline) return route.abort('failed');
      if (staleResponses > 0) {
        staleResponses--;
        return route.fulfill({ json: makeSnapshot(41, 310) });
      }
      const snapshot = makeSnapshot(revision, score);
      if (legacy) { delete snapshot.clock; delete snapshot.serverNow; }
      return route.fulfill({ json: snapshot });
    });
    await page.routeWebSocket(/\/api\/game\/ws\?room=ABC123$/, ws => {
      sockets.push(ws);
      if (autoReady) ws.send(JSON.stringify({ type: 'ready' }));
    });
    await page.goto(origin + '/?room=' + room);
    const scoreLabel = page.getByText('Твои очки', { exact: true }).locator('..');
    const expectScore = value => scoreLabel.getByText(String(value), { exact: true }).waitFor({ timeout: 8000 });
    await expectScore(300);
    await until(() => sockets.length === 1 && gets >= 2, 'Initial subscription and snapshot did not complete');
    // Wait for the READY snapshot to render before measuring healthy polling.
    await page.getByText('● На связи', { exact: true }).waitFor({ timeout: 8000 });
    await sleep(700);
    const healthyGets = gets;
    await sleep(1300);
    assert.equal(gets, healthyGets, 'Healthy WebSocket must not keep polling REST');

    revision = 41; score = 310;
    sockets[0].send(patch(40, 41, 310));
    await expectScore(310);
    sockets[0].send(patch(40, 41, 999));
    await sleep(150);
    await expectScore(310);
    assert.equal(gets, healthyGets, 'Normal and duplicate patches must not fetch snapshots');

    // Revision 42 is missing. The first REST reply is deliberately stale.
    revision = 43; score = 330; staleResponses = 1;
    sockets[0].send(patch(42, 43, 330));
    await expectScore(330);
    await until(() => gets >= healthyGets + 2, 'Revision gap must survive a stale snapshot');

    // No READY on the replacement socket yet: existing REST polling must recover the state.
    autoReady = false;
    revision = 44; score = 340;
    sockets[0].close({ code: 1012, reason: 'test reconnect' });
    await expectScore(340);
    await until(() => sockets.length >= 2, 'WebSocket did not reconnect');
    const beforeFallback = gets;
    await sleep(1200);
    assert.ok(gets > beforeFallback, 'Polling must continue until replacement subscription is ready');
    const replacement = sockets.at(-1);
    replacement.send(JSON.stringify({ type: 'ready' }));
    await page.getByText('● На связи', { exact: true }).waitFor({ timeout: 8000 });
    await sleep(700);
    const afterReconnect = gets;
    revision = 45; score = 350;
    replacement.send(patch(44, 45, 350));
    await expectScore(350);
    await sleep(1200);
    assert.equal(gets, afterReconnect, 'Polling must stop after resynchronization');

    // A real outage changes only the compact status, never the game layout.
    const beforeLayout = await scoreLabel.boundingBox();
    const beforeOfflineSockets = sockets.length;
    offline = true;
    autoReady = false;
    replacement.close({ code: 1012, reason: 'offline' });
    await page.locator('[data-connection="offline"]').waitFor({ timeout: 8000 });
    assert.equal(await page.locator('.reconnection-notice').count(), 0);
    assert.equal(await page.getByText('Соединение потеряно', { exact: true }).count(), 0);
    assert.deepEqual(await scoreLabel.boundingBox(), beforeLayout);
    const retry = page.getByRole('button', { name: 'Подключиться снова' });
    const retryGets = gets;
    await retry.click();
    await until(() => gets > retryGets, 'Manual retry did not fetch a snapshot');
    await until(() => sockets.length > beforeOfflineSockets, 'Offline socket was not replaced');
    offline = false;
    autoReady = true;
    sockets.at(-1).send(JSON.stringify({ type: 'ready' }));
    await page.getByText('● На связи', { exact: true }).waitFor({ timeout: 8000 });

    // The listener's watermark detects a missed last event without a further game action.
    revision = 46; score = 360;
    sockets.at(-1).send(JSON.stringify({ type: 'resync', room, revision }));
    await expectScore(360);
    // Rollback to a REST-only server: the old snapshot lacks the new clock.
    legacy = true; revision = 47; score = 370;
    sockets.at(-1).close({ code: 1012, reason: 'rollback' });
    await expectScore(370);
    const getsBefore = gets;
    await sleep(1200);
    assert.ok(gets > getsBefore, 'REST-only rollback must preserve polling');
    console.log('Room transport browser smoke passed: deltas, duplicate, gap, reconnect, fallback, watermark, rollback');
  } finally { await page.close(); }
}
