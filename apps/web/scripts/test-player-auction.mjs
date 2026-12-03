import assert from 'node:assert/strict';

export async function testPlayerAuction(browser, origin) {
  const room = 'PLAY01';
  const self = { id: 'you', name: 'Саша', score: 300 };
  const leader = { id: 'other', name: 'Марина', score: 320 };
  const behind = { id: 'behind', name: 'Ира', score: 290 };
  const hint = 'Эту мелодию включают, когда до конца вечеринки остаётся всего несколько минут. В кухне ещё кто-то танцует, а друзья уже ищут ключи и пытаются вспомнить, как добрались сюда. Песня звучит так бодро, что все остаются!'.padEnd(220, '!');
  assert.equal(hint.length, 220);
  for (const [width, height] of [[320, 568], [375, 667], [393, 852], [430, 932], [1280, 800]]) {
    const mobile = width < 750;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
    let snapshot = {
      id: room, revision: 1, status: 'bidding', auctionEnabled: true,
      round: 1, totalRounds: 4, players: [self, leader, behind], winnerId: null,
      clock: { active: false, elapsedMs: 0, startedAt: null, confirmedAt: null }, serverNow: Date.now(),
      blockedPlayerIds: [], playbackActive: false, revealedHints: [], introHint: hint,
      song: { id: 'song-1', points: 10, availablePoints: 10, category: 'Поп' },
      currentBid: { playerId: leader.id, commandId: 'lead', points: 30, seconds: 10 },
      bidHistory: [{ playerId: self.id, commandId: 'prev', points: 20, seconds: 10 }],
    };
    let socket;
    const commands = [];
    const publish = changes => {
      snapshot = { ...snapshot, ...changes, revision: snapshot.revision + 1 };
      socket.send(JSON.stringify({ type: 'resync', room, revision: snapshot.revision }));
    };
    try {
      await page.addInitScript(saved => {
        localStorage.setItem('melody-session', JSON.stringify(saved));
      }, { room, token: 'test-token', role: 'player', playerId: self.id });
      await page.route('**/api/game?room=' + room, route => route.fulfill({ json: snapshot }));
      await page.route('**/api/game', route => {
        assert.equal(route.request().method(), 'POST');
        const request = route.request().postDataJSON();
        assert.equal(request.action, 'command');
        commands.push(request.command);
        snapshot = {
          ...snapshot, revision: snapshot.revision + 1,
          currentBid: { ...request.command, playerId: self.id, commandId: request.command.id },
        };
        return route.fulfill({ json: { ok: true } });
      });
      await page.routeWebSocket(new RegExp('/api/game/ws\\?room=' + room + '$'), ws => {
        socket = ws;
        ws.send(JSON.stringify({ type: 'ready' }));
      });
      await page.goto(origin + '/?room=' + room);
      await page.getByText('● На связи', { exact: true }).waitFor();
      const submit = page.getByRole('button', { name: /Перебить ставку/ });
      const points = page.getByRole('spinbutton', { name: 'Очки ставки' });
      const seconds = page.getByRole('spinbutton', { name: 'Время ставки в секундах' });
      await submit.waitFor();
      assert.equal(await submit.isEnabled(), false);
      assert.equal(await points.inputValue(), '30');
      assert.equal(await seconds.inputValue(), '10');

      const gaps = page.getByRole('group', { name: 'Разница в очках с соседями по таблице' });
      if (mobile) {
        const fullyVisible = async locator => {
          const box = await locator.boundingBox();
          assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 &&
            box.y + box.height <= height + 1, JSON.stringify({ width, height, box, locator: locator.toString() }));
        };
        const hintBlock = page.locator('.auction-summary__hint');
        assert.ok((await hintBlock.textContent()).includes(hint));
        await fullyVisible(hintBlock);
        await fullyVisible(page.locator('.auction-summary__leader'));
        await fullyVisible(submit);
        if (height >= 740) {
          await gaps.getByText('Марина').waitFor();
          assert.ok(await gaps.getByText('20 очк.').isVisible());
          assert.ok(await gaps.getByText('10 очк.').isVisible());
          await fullyVisible(gaps);
        } else {
          assert.equal(await gaps.isVisible(), false, 'Short auction must not give up space for rank gaps');
        }
        const box = await submit.boundingBox();
        assert.ok(height - box.y - box.height <= 16, 'Submit stays at bottom');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const steppers = await page.locator('.auction-bid-form__stepper button').all();
        assert.equal(steppers.length, 4);
        for (const step of steppers) {
          await fullyVisible(step);
          const target = await step.boundingBox();
          assert.ok(target.width >= 44 && target.height >= 44);
        }
      } else {
        assert.equal(await page.getByRole('button', { name: 'Таблица →' }).isVisible(), false);
        assert.equal(await page.locator('.auction-bid-form__quick').isVisible(), true);
      }

      await page.getByRole('button', { name: 'Увеличить ставку на 10 очков' }).click();
      await page.getByRole('button', { name: 'Уменьшить время на 1 секунду' }).click();
      assert.equal(await points.inputValue(), '40');
      assert.equal(await seconds.inputValue(), '9');
      assert.equal(await submit.isEnabled(), true);
      assert.equal(commands.length, 0, 'Steppers must not submit');
      if (mobile) {
        await page.getByRole('button', { name: 'Таблица →' }).click();
        await page.getByRole('region', { name: 'Таблица результатов' }).waitFor();
        assert.equal(await submit.isVisible(), false);
        assert.ok(await gaps.getByText('20 очк.').isVisible());
        assert.ok(await gaps.getByText('10 очк.').isVisible());
        publish({
          currentBid: { ...snapshot.currentBid, commandId: 'new-lead', points: 50 },
          players: [self, { ...leader, score: 300 }, behind],
        });
        await gaps.getByText('поровну', { exact: true }).waitFor();
        await page.getByRole('button', { name: '← К игре' }).click();
        assert.equal(await points.inputValue(), '40');
        assert.equal(await seconds.inputValue(), '9');
        await page.locator('.auction-summary__values').getByText('50', { exact: true }).waitFor();
        assert.equal(await submit.isEnabled(), false, 'A draft cannot beat the updated leader');
      }
      await points.fill('65');
      await submit.click();
      await page.getByText('✓ Твоя ставка принята').waitFor();
      assert.deepEqual(commands.map(({ type, songId, points, seconds }) => ({ type, songId, points, seconds })),
        [{ type: 'bid', songId: 'song-1', points: 65, seconds: 9 }]);

      publish({ status: 'openAnswer', clock: { active: true, elapsedMs: 0, startedAt: Date.now(), confirmedAt: Date.now() }, serverNow: Date.now(), currentBid: { ...snapshot.currentBid, playerId: leader.id } });
      const stop = page.getByRole('button', { name: 'Я знаю ответ. Нажать STOP' });
      await stop.waitFor();
      assert.equal(await stop.isEnabled(), true);
      if (mobile) {
        const box = await stop.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= height + 1, 'STOP remains visible after auction');
      }
    } finally { await page.close(); }
  }
  console.log('Player auction browser smoke passed: 320–430px phones, desktop, full hint, bottom controls, live draft validation and STOP');
}
