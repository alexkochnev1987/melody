import assert from 'node:assert/strict';

export async function testPlayerAuction(browser, origin) {
  const room = 'ABC123';
  const player = { id: 'self', name: 'Игрок', score: 340 };
  const opponent = { id: 'other', name: 'Максим', score: 370 };
  const hint = 'Когда отношения закончились, но танцевать под них всё ещё хочется.';
  const longHint = 'Когда отношения закончились, но танцевать под них всё ещё хочется. '.repeat(3).trim();
  for (const [width, height] of [[320,568],[375,667],[390,844],[430,932]]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    let revision = 1, status = 'bidding', introHint = hint;
    let currentBid = { playerId: 'other', points: 50, seconds: 7, commandId: 'first', songId: 'song' };
    let bidSent;
    try {
      await page.addInitScript(saved => localStorage.setItem('melody-session', JSON.stringify(saved)),
        { room, token: 'test-token', role: 'player', playerId: player.id });
      await page.routeWebSocket(/\/api\/game\/ws\?room=ABC123$/, () => { /* Keep REST fallback active until READY. */ });
      await page.route('**/api/game?room=ABC123', route => route.fulfill({ json: {
        id: room, revision, status, auctionEnabled: true, startingPoints: 300, currentBid,
        bidHistory: [], roundResult: null, choiceOpen: false, round: 1, totalRounds: 30,
        players: [player, opponent], winnerId: null, chooserId: null, blockedPlayerIds: [],
        playbackActive: false, remainingSeconds: currentBid.seconds, board: [],
        hintLevel: 0, revealedHints: [], introHint, song: { id: 'song', points: 10, category: 'Хиты 2000-х' },
        clock: { active: false, elapsedMs: 0, startedAt: null, confirmedAt: null }, serverNow: Date.now(),
      }}));
      await page.route('**/api/game', route => {
        bidSent = route.request().postDataJSON().command;
        return route.fulfill({ json: { ok: true } });
      });
      await page.goto(origin + '/?room=' + room);
      const clue = page.locator('.auction-summary__hint');
      const info = page.locator('.player-screen__information');
      const submit = page.getByRole('button', { name: 'Перебить ставку', exact: true });
      const points = page.getByRole('spinbutton', { name: 'Очки ставки' });
      const seconds = page.getByRole('spinbutton', { name: 'Время ставки в секундах' });
      await clue.waitFor();
      assert.ok((await clue.textContent()).includes(hint));
      await page.getByText('● На связи', { exact: true }).waitFor();
      const bounds = await clue.evaluate(el => {
        const r = el.getBoundingClientRect(), parent = el.closest('.player-screen__information').getBoundingClientRect();
        return { visible: r.top < parent.bottom && r.bottom > parent.top, width: r.width, x: r.x };
      });
      assert.ok(bounds.visible && bounds.width > 0 && bounds.x >= 0, 'Clue initially hidden at ' + width);
      const submitBounds = await submit.boundingBox();
      assert.ok(submitBounds && submitBounds.y + submitBounds.height <= height + 1, 'Submit outside viewport at ' + width);
      assert.equal(await submit.isDisabled(), true);
      await page.getByRole('button', { name: 'Увеличить ставку на 10 очков' }).click();
      await page.getByRole('button', { name: 'Уменьшить время на 1 секунду' }).click();
      assert.equal(await points.inputValue(), '60');
      assert.equal(await seconds.inputValue(), '6');
      assert.equal(await submit.isEnabled(), true);
      // A newer bid changes validation but cannot erase a draft.
      revision++; currentBid = { ...currentBid, points: 60, commandId: 'second' }; introHint = longHint;
      await page.getByText(longHint, { exact: false }).waitFor();
      assert.equal(await points.inputValue(), '60');
      assert.equal(await seconds.inputValue(), '6');
      await info.evaluate(el => { el.scrollTop = el.scrollHeight; });
      const fixed = await submit.boundingBox();
      assert.ok(fixed && Math.abs(fixed.y - submitBounds.y) <= 25, 'Submit moved with clue scroll');
      const overflow = await page.locator('.player-screen--auction').evaluate(el => el.scrollWidth > el.clientWidth + 1);
      assert.equal(overflow, false, 'Horizontal overflow at ' + width);
      await submit.click();
      assert.equal(bidSent.type, 'bid'); assert.equal(bidSent.points, 60); assert.equal(bidSent.seconds, 6);
      revision++; currentBid = { ...currentBid, playerId: 'self', commandId: 'own' };
      await page.getByText('✓ Твоя ставка принята').waitFor();
      await page.getByRole('button', { name: '🏆 Таблица' }).click();
      await page.locator('.player-screen__leaderboard').getByText('Максим', { exact: false }).waitFor();
      await page.getByRole('button', { name: '🎮 Игра' }).click();
      await page.getByText(longHint, { exact: false }).waitFor();
      revision++; status = 'playing'; introHint = null;
      await page.getByRole('progressbar', { name: 'Оставшееся время фрагмента' }).waitFor();
      assert.equal(await page.getByLabel('Оставшееся время', { exact: true }).textContent(), '00:07');
      console.log('Player auction browser smoke passed at ' + width + 'x' + height);
    } finally { await page.close(); }
  }
}
