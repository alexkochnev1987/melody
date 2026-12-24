import assert from 'node:assert/strict';

export async function testPlayerEntry(browser, origin) {
  const room = 'ABC123';
  const player = { id: 'guest-1', name: 'Саша', score: 175 };
  const joined = { room, playerId: player.id, token: 'test-guest-token', recoveryCode: 'ABCD-EFGH-JKLM' };
  const savedSession = page => page.evaluate(() => JSON.parse(localStorage.getItem('melody-session')));
  const invite = origin + '/?room=' + room;

  async function withPhone(recoverable, test) {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
    const commands = [];
    const unexpected = [];
    try {
      await page.route('**/*', route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        unexpected.push(route.request().url());
        return route.abort();
      });
      await page.route('**/api/game?room=' + room, route => route.fulfill({ json: {
        id: room, revision: 1, status: 'bidding', auctionEnabled: true,
        startingPoints: 300, round: 1, totalRounds: 4, players: [player],
        currentBid: null, bidHistory: [], winnerId: null, chooserId: null,
        blockedPlayerIds: [], playbackActive: false, revealedHints: [], introHint: 'Мини-подсказка',
        board: [{ id: 'song-1', category: 'Поп', points: 10, played: false, selected: true }],
        song: { id: 'song-1', points: 10, availablePoints: 10, category: 'Поп' },
        clock: { active: false, elapsedMs: 0, startedAt: null, confirmedAt: null }, serverNow: Date.now(),
      } }));
      await page.route('**/api/game', route => {
        const request = route.request();
        assert.equal(request.method(), 'POST');
        const command = request.postDataJSON();
        commands.push(command);
        if (command.action === 'recover') {
          return recoverable
            ? route.fulfill({ json: { ...joined, name: player.name, score: player.score, restored: true } })
            : route.fulfill({ status: 404, json: { error: 'Место не найдено' } });
        }
        if (command.action === 'join') return route.fulfill({ json: joined });
        return route.fulfill({ status: 400, json: { error: 'Unexpected test command' } });
      });
      await page.routeWebSocket(/\/api\/game\/ws\?room=ABC123$/, ws => {
        ws.send(JSON.stringify({ type: 'ready' }));
      });
      await test(page, commands);
      assert.deepEqual(unexpected, [], 'The entry flow should not depend on external network access');
    } finally { await page.close(); }
  }

  await withPhone(false, async (page, commands) => {
    const recovery = page.waitForResponse(response => response.url().endsWith('/api/game') &&
      response.request().postDataJSON()?.action === 'recover');
    await page.goto(invite);
    assert.equal((await recovery).status(), 404);
    await page.getByText(room, { exact: false }).first().waitFor();
    assert.equal(await page.getByRole('main').evaluate(el => getComputedStyle(el).maxWidth), '440px');
    assert.equal(await page.getByRole('heading', { name: /Узнал мелодию/ }).isVisible(), false, 'Invite must skip the home promo');
    assert.equal(await page.getByRole('button', { name: 'Создать комнату' }).isVisible(), false);
    assert.equal(await page.getByRole('textbox', { name: 'Код комнаты' }).isVisible(), false);

    const name = page.getByRole('textbox', { name: /(?:твоё |твое )?имя/i });
    const submit = page.getByRole('button', { name: 'Войти', exact: true });
    for (const control of [name, submit]) {
      await control.waitFor();
      const bounds = await control.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 321 &&
        bounds.y + bounds.height <= 569, `Entry control is outside the first screen: ${JSON.stringify(bounds)}`);
    }
    await name.fill(player.name);
    await submit.waitFor();
    assert.ok(await submit.isEnabled());
    await name.press('Enter');
    const avatar = page.getByRole('button', { name: 'Меню игрока', exact: true });
    await avatar.waitFor();
    assert.deepEqual(commands.filter(command => command.action === 'join'), [
      { action: 'join', room, name: player.name },
    ]);
    assert.deepEqual(await savedSession(page), { ...joined, role: 'player' });

    await avatar.click();
    const menu = page.getByRole('dialog');
    assert.equal(await menu.getByRole('link', { name: 'Моя статистика' }).getAttribute('href'), '/profile');
    const leave = menu.getByRole('button', { name: 'Выйти из комнаты', exact: true });
    const confirmation = page.getByRole('dialog', { name: 'Выйти из комнаты?' });
    await leave.click();
    await confirmation.waitFor();
    await confirmation.getByRole('button', { name: 'Остаться', exact: true }).click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal((await savedSession(page)).playerId, player.id);
    // Escape closes the remaining menu; focus should return to the avatar and
    // the game behind it should still be intact.
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    await page.getByRole('region', { name: 'Экран игрока' }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Меню игрока');
    await avatar.click();
    await leave.click();
    await confirmation.getByRole('button', { name: /^Выйти(?: из комнаты)?$/ }).click();
    await avatar.waitFor({ state: 'hidden' });
    assert.equal(await savedSession(page), null);
    assert.equal(new URL(page.url()).search, '');
  });

  await withPhone(false, async page => {
    await page.goto(invite);
    await page.getByText('Вернуться по коду восстановления', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Личный код восстановления' }).waitFor();
    await page.getByRole('button', { name: 'Ввести другой код' }).click();
    const roomInput = page.getByRole('textbox', { name: 'Код комнаты' });
    await roomInput.waitFor();
    assert.equal(await roomInput.inputValue(), '');
    await page.getByRole('button', { name: 'Вернуться к приглашению' }).click();
    await roomInput.waitFor({ state: 'hidden' });
    await page.getByText('КОМНАТА ' + room, { exact: true }).waitFor();
  });

  await withPhone(true, async (page, commands) => {
    await page.goto(invite);
    await page.getByRole('button', { name: 'Вернуться в игру' }).click();
    await page.getByRole('region', { name: 'Экран игрока' }).waitFor();
    assert.equal((await savedSession(page)).playerId, player.id);
    assert.equal((await savedSession(page)).token, joined.token);
    assert.ok(commands.some(command => command.action === 'recover' && command.room === room));
    assert.equal(commands.filter(command => command.action === 'join').length, 0,
      'Recovering a seat must not create another player');
  });

  await withPhone(false, async page => {
    await page.goto(origin + '/');
    await page.getByRole('heading', { name: /Узнал мелодию/ }).waitFor();
    assert.equal(await page.getByRole('main').evaluate(el => getComputedStyle(el).maxWidth), '1280px');
    await page.getByRole('button', { name: 'Создать комнату' }).waitFor();
    await page.getByRole('textbox', { name: 'Код комнаты' }).waitFor();
  });

  await withPhone(false, async (page, commands) => {
    await page.goto(invite + '&display=1');
    await page.getByRole('heading', { name: 'Играем!' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Меню игрока' }).isVisible(), false);
    assert.deepEqual(commands, []);
  });

  await withPhone(false, async (page, commands) => {
    await page.addInitScript(saved => {
      localStorage.setItem('melody-session', JSON.stringify(saved));
    }, { room, token: 'test-host-token', role: 'host' });
    await page.goto(invite);
    await page.getByRole('heading', { name: 'Пульт ведущего' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Меню игрока' }).isVisible(), false);
    assert.deepEqual(commands, []);
  });

  console.log('Player entry browser smoke passed: 320px QR, Enter, recovery, avatar menu and safe leave');
}
