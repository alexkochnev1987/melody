import assert from 'node:assert/strict';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { applyCommand, createGame } from '../lib/game.ts';
import { roomSnapshot } from '../lib/game-realtime.ts';

const room = 'HOST01';
const hostTitle = 'Тестовое название песни';
const artist = 'Тестовый исполнитель';
const hint = 'Эту мелодию включают, когда до конца вечеринки остаётся всего несколько минут. В кухне ещё кто-то танцует, а друзья уже ищут ключи и пытаются вспомнить, как добрались сюда. Песня звучит так бодро, что все остаются!'.padEnd(220, '!');
const firstSong = { id: '2c1a5987-d49a-4591-9e1d-9a7abc36e580', title: hostTitle, artist, points: 10,
  category: 'Поп', youtubeId: 'abcdefghijk', startSeconds: 10, introHint: hint };
const players = ['Марина', 'Саша', 'Ира', 'Дима', 'Лена', 'Максим', 'Оля', 'Антон'];
const videoStub = `
  window.YT = { Player: function(video, options) {
    video.innerText = 'YouTube · тестовый плеер';
    video.style.cssText = 'display:grid;place-items:center;height:100%;color:#bbb';
    let time = options.playerVars.start || 0, id, firstPlay = true;
    window.testPlayerInstances = (window.testPlayerInstances || 0) + 1;
    window.testPosition = time;
    window.testSeekCount = window.testSeekCount || 0;
    this.getCurrentTime = () => time;
    this.playVideo = () => {
      if (firstPlay && window.blockFirstPlay) {
        firstPlay = false;
        options.events.onAutoplayBlocked();
        return;
      }
      clearInterval(id);
      options.events.onStateChange({ data: 1 });
      id = setInterval(() => { time += 0.1; window.testPosition = time; }, 100);
    };
    this.pauseVideo = () => { clearInterval(id); options.events.onStateChange({ data: 2 }); };
    this.seekTo = value => { time = value; window.testPosition = time; window.testSeekCount++; };
    this.destroy = () => { clearInterval(id); };
    setTimeout(() => options.events.onReady(), 25);
  }};
  window.onYouTubeIframeAPIReady?.();
`;
const full = async (target, width, height) => {
  const box = await target.boundingBox();
  assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 &&
    box.y + box.height <= height + 1, JSON.stringify({ width, height, box, locator: target.toString() }));
};
const waitEnabled = locator => locator.and(locator.page().locator('button:enabled')).waitFor({ timeout: 12000 });
const take = (page, name) => process.env.MELODY_HOST_SHOTS
  ? page.screenshot({path:join(process.env.MELODY_HOST_SHOTS, name)}) : Promise.resolve();

export async function testHostAuction(browser, origin) {
  function auction(withBid, playerCount = players.length) {
    let game = createGame(room, [firstSong, { ...firstSong, id: '9c6054c3-7973-45a3-9766-c158550ffaf1', title: 'Другая песня' }]);
    players.slice(0, playerCount).forEach((name, i) => {
      game = applyCommand(game, { type: 'join', id: randomUUID(), playerId: 'player-' + i, name });
      if (i > 0) game = applyCommand(game, { type: 'adjust', id: randomUUID(), playerId: 'player-' + i, delta: -10 * i, reason: 'fixture' });
    });
    game = applyCommand(game, { type: 'choose', id: randomUUID(), songId: firstSong.id });
    if (withBid) game = applyCommand(game, { type: 'bid', id: randomUUID(), songId: firstSong.id, playerId: 'player-0', points: 40, seconds: 3 });
    return game;
  }

  async function setup(game, failScript = false, failExpire = false) {
    let scriptRequests = 0;
    const commands = [];
    const sockets = new Set();
    function publish() {
      for (const ws of sockets) ws.send(JSON.stringify({ type: 'resync', room, revision: game.revision }));
    }
    const add = async (role, width, height, playerId = 'player-0') => {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 750, hasTouch: width < 750 });
      if (role !== 'display') await page.addInitScript(saved => {
        localStorage.setItem('melody-session', JSON.stringify(saved));
      }, { room, token: role, role, ...(role === 'player' && { playerId }) });
      await page.routeWebSocket(new RegExp('/api/game/ws\\?room=' + room + '$'), ws => {
        sockets.add(ws);
        ws.onClose(() => sockets.delete(ws));
        ws.send(JSON.stringify({ type: 'ready' }));
      });
      await page.route('**/api/game?room=' + room, route => route.fulfill({ json: {
        ...roomSnapshot(game), ...(role === 'host' && { hostSong: game.songs[game.songIndex] }),
      } }));
      await page.route('**/api/game', route => {
        const { command } = route.request().postDataJSON();
        commands.push(command);
        const loseExpire = command.type === 'expire' ? failExpire : false;
        if (loseExpire) failExpire = false;
        if (loseExpire === 'dropped') return route.abort('failed');
        try {
          game = applyCommand(game, role === 'player' ? { ...command, playerId } : command);
          publish();
          if (loseExpire === 'applied') return route.abort('failed');
          return route.fulfill({ json: roomSnapshot(game) });
        } catch (error) {
          return route.fulfill({ status: 400, json: { error: error.message } });
        }
      });
      await page.route('**/api/local-address', route => route.fulfill({ json: { origin } }));
      await page.route('https://www.youtube.com/iframe_api', route => {
        scriptRequests++;
        return failScript && scriptRequests === 1 ? route.abort('failed') :
          route.fulfill({ contentType:'text/javascript', body: videoStub });
      });
      await page.goto(origin + '/?room=' + room + (role === 'display' ? '&display=1' : ''));
      await page.getByText('● На связи', { exact: true }).waitFor();
      return page;
    };
    return { add, commands, getGame: () => game, getScriptRequests: () => scriptRequests };
  }

  for (const [width, height] of [[320,568],[393,852],[430,932],[1280,800]]) {
    const fixture = await setup(auction(true));
    const host = await fixture.add('host', width, height);
    try {
      const launch = host.getByRole('button', { name: 'Закрыть торги и включить фрагмент' });
      await launch.waitFor();
      if (width <= 750) {
        const table = host.getByRole('button', { name: 'Таблица', exact: true });
        await full(table, width, height);
        await full(host.locator('.host-auction-setting'), width, height);
        await full(launch, width, height);
        const area = host.locator('.host-round-body');
        const clue = area.locator('.auction-summary__hint');
        assert.ok((await clue.textContent()).includes(hint));
        const geometry = await area.evaluate(el => {
          const hint = el.querySelector('.auction-summary__hint').getBoundingClientRect();
          return { hint: hint.toJSON(), parent: el.getBoundingClientRect().toJSON(), visible: hint.bottom <= el.getBoundingClientRect().bottom + 1 };
        });
        assert.ok(geometry.visible, 'The entire clue is readable on ' + width + ': ' + JSON.stringify(geometry));
        await table.click();
        await host.getByRole('region', { name: 'Таблица лидеров' }).waitFor();
        await full(launch, width, height);
        assert.equal(await host.locator('.host-ranking li').count(), 8);
        assert.equal(await host.getByText('Марина · 40 очков · 3 с', {exact:true}).isVisible(), true);
        assert.equal(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.equal(fixture.commands.length, 0, 'Table is only a local view switch');
        if (width === 393) await take(host, '01-host-table.png');
        await host.getByRole('button', { name: 'Аукцион', exact: true }).click();
        await full(launch, width, height);
      } else {
        assert.equal(await host.getByRole('button', { name: 'Таблица', exact: true }).isVisible(), false);
        assert.ok(await host.getByRole('heading', { name: 'Таблица лидеров' }).isVisible());
      }
    } finally { await host.close(); }
  }

  const cancelled = await setup(auction(true));
  const cancelHost = await cancelled.add('host', 393, 852);
  const cancelPlayer = await cancelled.add('player', 393, 852);
  try {
    const checkbox = cancelHost.getByRole('checkbox', { name: 'Играть без аукциона' });
    await checkbox.click();
    await cancelPlayer.getByRole('heading', { name: 'Раунд без торгов' }).waitFor();
    await cancelHost.getByRole('checkbox', { name: 'Играть без аукциона', checked: true }).waitFor();
    assert.equal(cancelled.getGame().currentBid, null);
    assert.equal(cancelled.getGame().players[0].score, 300);
    await cancelHost.reload();
    await cancelHost.getByText('● На связи', { exact: true }).waitFor();
    assert.equal(await checkbox.isChecked(), true);
    await checkbox.click();
    await cancelPlayer.getByRole('button', { name: /Сделать ставку/ }).waitFor();
    await cancelHost.getByRole('checkbox', { name: 'Играть без аукциона', checked: false }).waitFor();
    assert.equal(await cancelPlayer.getByRole('spinbutton', { name: 'Время ставки в секундах' }).inputValue(), '7');
    await checkbox.click();
    await cancelHost.getByRole('button', { name: /Включить мелодию без торгов/ }).click();
    await waitEnabled(cancelPlayer.getByRole('button', { name: 'ОТВЕТИТЬ', exact: true }));
    assert.equal(cancelled.getGame().status, 'openAnswer');
    assert.equal(cancelled.getGame().playbackActive, true);
  } finally { await cancelHost.close(); await cancelPlayer.close(); }

  const fixture = await setup(auction(), true);
  const host = await fixture.add('host', 393, 852);
  const player = await fixture.add('player', 320, 568);
  const display = await fixture.add('display', 1280, 800);
  try {
    await player.getByRole('button', { name: 'Таблица →' }).click();
    const start = host.getByRole('button', {name:'Начать раунд без торгов'});
    await full(start, 393, 852);
    await take(host, '02-host-no-bids.png');
    await start.click();
    assert.equal(fixture.commands[0].bidCommandId, null);
    const reload = host.getByRole('button', { name: 'Перезагрузить плеер' });
    await reload.waitFor();
    await full(reload, 393, 852);
    await take(host, '03-host-reload.png');
    assert.equal(fixture.getGame().players[0].score, 300);
    await reload.click();
    const play = host.getByRole('button', {name:/Включить мелодию/});
    await waitEnabled(play);
    assert.equal(fixture.getScriptRequests(), 2);
    const answer = player.getByRole('button', { name: 'ОТВЕТИТЬ', exact: true });
    assert.equal(await answer.count(), 0, 'Do not arm the buzzer until real playback');
    await play.click();
    await waitEnabled(answer);
    await full(answer, 320, 568);
    await answer.click();
    assert.equal(fixture.getGame().winnerId, 'player-0');
    await host.getByText('ТОЛЬКО ДЛЯ ВЕДУЩЕГО').waitFor();
    assert.equal(await player.getByText(hostTitle).count(), 0);
    assert.equal(await display.getByText(hostTitle).count(), 0);
    await take(host, '04-host-judgment.png');
    await host.getByRole('button', { name: /Верно · \+10/ }).click();
    assert.equal(fixture.getGame().players[0].score, 310);
    await display.getByText(hostTitle, {exact:false}).first().waitFor();
    const before = await host.evaluate(() => ({ position: window.testPosition, seeks: window.testSeekCount, instances: window.testPlayerInstances }));
    await host.getByRole('button', { name: /Продолжить/ }).click();
    await host.waitForFunction(position => window.testPosition > position, before.position);
    assert.equal(await host.evaluate(() => window.testSeekCount), before.seeks);
    assert.equal(await host.evaluate(() => window.testPlayerInstances), before.instances);
    assert.equal(await answer.count(), 0, 'Revealed song cannot arm the buzzer');
    await host.getByRole('button', { name: /Пауза/ }).click();
    await host.getByRole('button', { name: /С начала песни/ }).click();
    assert.equal(await host.evaluate(() => window.testSeekCount), before.seeks + 1);
  } finally { await Promise.all([host.close(), player.close(), display.close()]); }

  const withBid = await setup(auction(true), false, 'dropped');
  const wagerHost = await withBid.add('host', 393, 852);
  try {
    await wagerHost.evaluate(() => { window.blockFirstPlay = true; });
    await wagerHost.getByRole('button', { name: 'Таблица', exact: true }).click();
    await wagerHost.getByRole('button', { name: 'Закрыть торги и включить фрагмент' }).click();
    await wagerHost.getByText('Браузер заблокировал автозапуск. Нажмите кнопку воспроизведения.').waitFor();
    await wagerHost.getByRole('button', { name: /Включить фрагмент/ }).click();
    const next = wagerHost.getByRole('button', { name: 'Перейти к оценке' });
    await waitEnabled(next);
    await take(wagerHost, '05-host-expiry-recovery.png');
    await wagerHost.reload();
    await waitEnabled(next);
    assert.equal(await wagerHost.getByRole('button', { name: /Включить фрагмент/ }).count(), 0);
    await next.click();
    await wagerHost.getByText('ТОЛЬКО ДЛЯ ВЕДУЩЕГО').waitFor();
    const expires = withBid.commands.filter(command => command.type === 'expire');
    assert.equal(expires.length, 2);
    assert.equal(expires[0].id, expires[1].id);
    assert.equal(withBid.getGame().players[0].score, 300, 'No charge without an explicit decision');
    assert.equal(withBid.getGame().status, 'awaitingJudgment');
  } finally { await wagerHost.close(); }

  const acknowledgementLost = await setup(auction(true), false, 'applied');
  const ackHost = await acknowledgementLost.add('host', 393, 852);
  try {
    await ackHost.getByRole('button', {name:'Закрыть торги и включить фрагмент'}).click();
    await ackHost.getByText('ТОЛЬКО ДЛЯ ВЕДУЩЕГО').waitFor();
    assert.equal(await ackHost.getByRole('button', {name:'Перейти к оценке'}).count(), 0);
    assert.equal(acknowledgementLost.commands.filter(command => command.type === 'expire').length, 1);
  } finally { await ackHost.close(); }

  // A wrong answer must resume from the paused position, without seeking
  // or allowing the previously blocked player to answer again.
  const resumed = await setup(auction());
  const resumeHost = await resumed.add('host', 393, 852);
  const first = await resumed.add('player', 320, 568);
  const second = await resumed.add('player', 393, 852, 'player-1');
  try {
    await resumeHost.getByRole('button', { name: 'Начать раунд без торгов' }).click();
    const firstAnswer = first.getByRole('button', { name: 'ОТВЕТИТЬ', exact: true });
    await waitEnabled(firstAnswer);
    await resumeHost.waitForFunction(() => window.testPosition >= 10.5);
    await firstAnswer.click();
    await resumeHost.getByText('ТОЛЬКО ДЛЯ ВЕДУЩЕГО').waitFor();
    const stopped = await resumeHost.evaluate(() => ({ position: window.testPosition, seeks: window.testSeekCount, instances: window.testPlayerInstances }));
    await resumeHost.getByRole('button', { name: /Неверно · −10/ }).click();
    await resumeHost.getByRole('button', { name: /Продолжить/ }).click();
    await waitEnabled(second.getByRole('button', { name: 'ОТВЕТИТЬ', exact: true }));
    await resumeHost.waitForFunction(position => window.testPosition > position, stopped.position);
    assert.equal(await resumeHost.evaluate(() => window.testSeekCount), stopped.seeks);
    assert.equal(await resumeHost.evaluate(() => window.testPlayerInstances), stopped.instances);
    assert.equal(resumed.getGame().players[0].score, 290);
    assert.equal(resumed.getGame().blockedPlayerIds.includes('player-0'), true);
    assert.equal(await firstAnswer.and(first.locator('button:enabled')).count(), 0);
    await resumeHost.getByRole('button', { name: /Пауза/ }).click();
    await resumeHost.getByRole('button', { name: /Продолжить/ }).waitFor();
    const pausedAt = await resumeHost.evaluate(() => window.testPosition);
    await resumeHost.getByRole('button', { name: /Продолжить/ }).click();
    await resumeHost.waitForFunction(position => window.testPosition > position, pausedAt);
    assert.equal(await resumeHost.evaluate(() => window.testSeekCount), stopped.seeks);
  } finally { await Promise.all([resumeHost.close(), first.close(), second.close()]); }

  const clip = await setup(auction(true));
  const clipHost = await clip.add('host', 393, 852);
  try {
    await clipHost.getByRole('button', { name: 'Закрыть торги и включить фрагмент' }).click();
    await clipHost.getByText('ТОЛЬКО ДЛЯ ВЕДУЩЕГО').waitFor();
    const end = await clipHost.evaluate(() => window.testPosition);
    assert.ok(end >= 12.9, 'Initial wager stops after its three-second limit');
    await clipHost.getByRole('button', { name: /Неверно · −40/ }).click();
    await clipHost.getByRole('button', { name: /Продолжить/ }).click();
    await clipHost.waitForFunction(position => window.testPosition > position, end);
    assert.ok(await clipHost.evaluate(() => window.testPosition >= 13), 'Second chance starts at the clip boundary, not the song start');
  } finally { await clipHost.close(); }

  const selected = auction(true);
  const old = await setup(applyCommand(selected, {type:'closeBidding', id:randomUUID()}));
  const stuckHost = await old.add('host', 320, 568);
  try {
    stuckHost.once('dialog', dialog => dialog.accept());
    await stuckHost.getByRole('button', {name:'Пропустить без начисления'}).click();
    await stuckHost.getByRole('button', {name:'Перейти к выбору следующей песни'}).waitFor();
    assert.equal(old.getGame().players[0].score, 300);
    assert.equal(old.getGame().status, 'revealed');
  } finally { await stuckHost.close(); }

  // With no players, host can still cancel and choose again.
  const empty = await setup(auction(false, 0));
  const emptyHost = await empty.add('host', 320, 568);
  try {
    assert.equal(await emptyHost.getByRole('button', {name:'Начать раунд без торгов'}).isDisabled(), true);
    await emptyHost.getByRole('button', {name:'Отменить торги'}).click();
    await emptyHost.getByText('Выберите песню для аукциона').waitFor();
    assert.deepEqual(empty.getGame().playedSongIds, []);
  } finally { await emptyHost.close(); }
  console.log('Host auction browser smoke passed: mobile table, no-bid buzzer, isolated player reload, idempotent clip recovery and safe skips.');
}
