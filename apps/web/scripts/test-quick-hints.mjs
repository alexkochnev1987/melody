import assert from 'node:assert/strict';

export async function testQuickHints(browser, origin) {
  const songNames = ['Первая песня', 'Вторая песня', 'Третья песня', 'Четвёртая песня'];
  const youtubeIds = ['00000000001', '00000000002', '00000000003', '00000000004'];
  const sourceUrl = 'https://example.test/first-song';
  const retryUrl = 'https://example.test/second-song';
  const firstHint = 'Первую песню записали на репетиции.';
  const secondHint = 'Для второго трека записали хлопки всей группы.';
  const data = songNames.map((title, i) => ({
    title, artist: 'Группа', category: 'Поп', youtubeId: youtubeIds[i],
    points: 10, videoTitle: title, channel: 'Артист', verification: 'verified', hints: [],
  }));
  const njson = (songs) => [{ type: 'batch', songs }, { type: 'done' }].map(event => JSON.stringify(event)).join('\n') + '\n';
  for (const width of [320, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: width < 500 ? 568 : 800 }, isMobile: width < 500, hasTouch: width < 500 });
    let requests = 0;
    let payload;
    let releaseFirstBatch;
    const waitForConcurrentEdit = new Promise(resolve => { releaseFirstBatch = resolve; });
    try {
      await page.route('**/api/generate', route => route.fulfill({ json: { songs: data } }));
      await page.route('**/api/hints', async route => {
        requests++;
        const body = route.request().postDataJSON();
        const expected = requests === 1 ? songNames : [songNames[1]];
        assert.deepEqual(body.songs.map(song => song.title), expected);
        if (requests === 1) {
          await waitForConcurrentEdit;
          return route.fulfill({ contentType: 'application/x-ndjson', body: njson([
            { index: 0, hints: [firstHint], sourceUrl, needsReview: true },
            { index: 1, hints: [], warning: 'Нет источника', needsReview: true },
            { index: 2, hints: ['Устаревшая подсказка'], sourceUrl: 'https://example.test/stale', needsReview: true },
            { index: 3, hints: ['Готовая подсказка для четвёртой песни'], needsReview: true },
          ]) });
        }
        if (requests === 2) {
          return route.fulfill({ status: 429, json: { error: 'Слишком много запросов. Попробуй позже.' } });
        }
        return route.fulfill({ contentType: 'application/x-ndjson', body: njson([
          { index: 0, hints: [secondHint], sourceUrl: retryUrl, needsReview: true },
        ]) });
      });
      // Capture the actual quick-create payload without creating any real room.
      await page.route('**/api/game', route => {
        payload = route.request().postDataJSON();
        return route.fulfill({ status: 400, json: { error: 'Test fixture: not creating a room' } });
      });
      await page.goto(origin + '/');
      const picker = page.getByTestId('quick-song-picker');
      await picker.getByLabel('Какую музыку подбираем?').fill('Ностальгические песни для нашей вечеринки');
      await picker.getByRole('button', { name: /Сгенерировать подборку/ }).click();
      await picker.getByText('Подбираем подсказки: 0 из 4', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Создать комнату без оставшихся подсказок' }).waitFor();
      const cards = page.getByTestId('song-form');
      await cards.nth(2).getByRole('textbox', { name: 'Название песни 3' }).fill('Переименованная третья');
      const firstCard = cards.nth(0);
      const firstText = firstCard.getByRole('textbox', { name: 'Предыгровая подсказка к песне 1' });
      await firstCard.getByLabel('Баллы', { exact: true }).fill('70');
      await firstCard.getByRole('button', { name: 'Выбрать это видео' }).click();
      await firstText.fill('Своя подсказка');
      const fourthText = cards.nth(3).getByRole('textbox', { name: 'Предыгровая подсказка к песне 4' });
      await fourthText.fill('Начал писать, передумал');
      await fourthText.fill('');
      releaseFirstBatch();
      await picker.getByText(/Готово подсказок: 2 из 3/).waitFor();
      assert.equal(await firstText.inputValue(), 'Своя подсказка');
      assert.equal(await fourthText.inputValue(), '', 'The user deliberately cleared this field while the request was pending');
      await cards.nth(3).getByRole('button', { name: 'Использовать подсказку AI' }).waitFor();
      await firstCard.getByText('Подсказка AI: ' + firstHint, { exact: true }).waitFor();
      await firstCard.locator(`a[href="${sourceUrl}"]`).waitFor();
      assert.equal(await cards.nth(2).getByRole('textbox', { name: 'Предыгровая подсказка к песне 3' }).inputValue(), '');
      assert.equal(await cards.nth(2).locator('a[href="https://example.test/stale"]').count(), 0);

      const secondCard = cards.nth(1);
      await secondCard.getByRole('button', { name: 'Повторить поиск подсказки' }).click();
      const alert = page.getByRole('region', { name: 'Уведомления' }).getByRole('alert')
        .filter({ hasText: 'Слишком много запросов. Попробуй позже.' });
      await alert.waitFor();
      const toast = alert.locator('..');
      assert.equal(await picker.getByRole('alert').count(), 0, 'Request errors belong to the global viewport');
      const bounds = await toast.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width, 'Toast fits the viewport');
      await toast.getByRole('button', { name: 'Закрыть уведомление' }).click();
      await toast.waitFor({ state: 'hidden' });
      await firstCard.locator(`a[href="${sourceUrl}"]`).waitFor();
      await secondCard.getByRole('button', { name: 'Повторить поиск подсказки' }).click();
      await secondCard.locator(`a[href="${retryUrl}"]`).waitFor();
      assert.equal(await secondCard.getByRole('textbox', { name: 'Предыгровая подсказка к песне 2' }).inputValue(), secondHint);
      assert.equal(requests, 3, 'Only the automatic batch and the two manual retries should make requests');

      await page.getByRole('button', { name: 'Создать комнату' }).click();
      await page.getByText('Test fixture: not creating a room').waitFor();
      assert.equal(payload.action, 'create');
      assert.equal(payload.songs[0].introHint, 'Своя подсказка');
      assert.equal(payload.songs[0].points, 70);
      assert.equal(payload.songs[0].youtubeId, youtubeIds[0]);
      assert.equal('hintSourceUrl' in payload.songs[0], false);
      assert.equal('draftId' in payload.songs[0], false);
      assert.equal(payload.songs[1].introHint, secondHint);
      assert.equal(payload.songs[2].title, 'Переименованная третья');
      assert.equal(payload.songs[2].introHint ?? '', '');
      assert.equal(payload.songs[3].introHint, '');
      assert.deepEqual(payload.songs[3].hints, [], 'No fallback auto-hint can leak into the live room after a manual clear');
    } finally { releaseFirstBatch(); await page.close(); }
  }
  console.log('Quick hints browser smoke passed: 320px and desktop, auto-start, one-card retry, sources and concurrent edits');
}
