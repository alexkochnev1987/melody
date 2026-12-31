import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { testRoomTransport } from './test-room-transport.mjs';
import { testPlayerAuction } from './test-player-auction.mjs';
import { testPlayerEntry } from './test-player-entry.mjs';
import { testQuickHints } from './test-quick-hints.mjs';
import { testHostAuction } from './test-host-auction.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const origin = 'http://127.0.0.1:3101';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3101'], { stdio:'inherit' });
let browser;
const user = { id:'tester', name:'Tester', email:'tester@example.test' };
const legacy = { id:'legacy', owner_id:user.id, title:'Старая игра', description:'', songs:[{title:'Old', artist:'Band', youtubeId:'12345678901', points:10, category:'Рок'}] };
const sharedGame = { ...legacy, id:'shared', owner_id:null, title:'Общая подборка', songs:[
  { ...legacy.songs[0], title:'Shared song', startSeconds:12 },
  { ...legacy.songs[0], title:'No video', youtubeId:'' },
] };
try {
  let ready = false;
  for (let i=0;i<100;i++) {
    try { if ((await fetch(origin + '/admin')).ok) { ready=true; break; } } catch {}
    if (server.exitCode !== null) break;
    await sleep(200);
  }
  assert.ok(ready, 'Next server did not start');
  browser = await chromium.launch({ headless:true });
  {
    const phone = await browser.newPage({ viewport:{ width:320,height:568 }, isMobile:true, hasTouch:true });
    const suffix = 'Новая категория с названием, которое не должно расширить мобильное окно';
    await phone.route('**/api/sets', r => r.fulfill({ json:{ games:[],user,googleConfigured:true } }));
    await phone.route('**/api/history', r => r.fulfill({ json:{games:[]} }));
    await phone.route('**/api/song-library**', r => {
      if (r.request().method()==='POST') {
        assert.deepEqual(r.request().postDataJSON().youtubeIds,['test_song_1']);
        return r.fulfill({json:{verified:['test_song_1'],unavailable:[],retry:[]}});
      }
      const mine = new URL(r.request().url()).searchParams.get('mine') === '1';
      return r.fulfill({json:{songs:mine?[{youtubeId:'test_song_1',title:'Очень длинное название песни, которое переносится в несколько строк на телефоне',artist:'Автор',metadata:{},mine:true}]:[],nextOffset:null}});
    });
    await phone.route('**/api/song-library/categories?*', r => r.fulfill({ json:{categories:[]} }));
    try {
      await phone.goto(origin+'/admin');
      await phone.getByRole('button',{name:'Каталог песен',exact:true}).click();
      const catalog = phone.getByRole('dialog',{name:'Каталог песен'});
      await catalog.getByText('Общий каталог пока пуст',{exact:false}).waitFor();
      assert.equal(await catalog.getByRole('searchbox').evaluate(el=>el===document.activeElement),false,'Search must not open the phone keyboard automatically');
      await catalog.getByRole('button',{name:'Мои песни',exact:true}).click();
      await catalog.getByText('Автор',{exact:true}).waitFor();
      await catalog.getByRole('button',{name:'Собрать игру',exact:true}).click();
      await catalog.getByRole('button',{name:'Категория: Разное',exact:false}).click();
      await catalog.getByRole('button',{name:'Новая категория…',exact:true}).click();
      await catalog.getByLabel('Название категории').fill(suffix.slice(0,59));
      await catalog.getByRole('button',{name:'Мои песни',exact:true}).click();
      await catalog.getByRole('button',{name:'Выбрать',exact:true}).click();
      const box = await catalog.boundingBox();
      const footer = await catalog.getByRole('button',{name:'Добавить выбранные (1)',exact:true}).boundingBox();
      assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=320 && box.y+box.height<=568);
      assert.ok(footer && footer.y+footer.height<=568,'Add action should remain visible');
      await catalog.getByRole('button',{name:'Добавить выбранные (1)',exact:true}).click();
      await catalog.getByText('Добавлено: 1',{exact:false}).waitFor();
    } finally { await phone.close(); }
  }

  {
    const phone = await browser.newPage({ viewport:{ width:375,height:720 }, isMobile:true, hasTouch:true });
    const songs = Array.from({ length:70 }, (_, index) => ({
      youtubeId:String(index).padStart(11,'0'), title:'Каталог ' + String(index + 1).padStart(2,'0'), artist:'Артист',
      metadata:{}, mine:false,
    }));
    let categoryRequests = 0;
    let categoryExists = true;
    let retry = false;
    const loadedOffsets = [];
    await phone.route('**/api/sets', r => r.fulfill({ json:{ games:[],user,googleConfigured:true } }));
    await phone.route('**/api/history', r => r.fulfill({ json:{games:[]} }));
    await phone.route('**/api/song-library?*', async r => {
      const { searchParams } = new URL(r.request().url());
      const after = JSON.parse(searchParams.get('after') ?? 'null');
      if (searchParams.get('category') === 'Рок') {
        assert.equal(after, null);
        await sleep(350);
        return r.fulfill({ json:{ songs:categoryExists ? [songs.at(-1)] : [], nextCursor:null } });
      }
      const offset = after ? songs.findIndex(song => song.youtubeId === after[2]) + 1 : 0;
      loadedOffsets.push(offset);
      if (offset === 20 && !retry) {
        retry = true;
        return r.fulfill({ status:503, json:{ error:'Ошибка загрузки' } });
      }
      const page = songs.slice(offset, offset + 20);
      const last = page.at(-1);
      return r.fulfill({ json:{ songs:page, nextCursor:offset + 20 < songs.length ? [last.title,last.artist,last.youtubeId] : null } });
    });
    await phone.route('**/api/song-library/categories?*', r => {
      categoryRequests++;
      return r.fulfill({ json:{categories:categoryExists ? ['Рок','Поп'] : []} });
    });
    try {
      await phone.goto(origin+'/admin');
      await phone.getByRole('button',{name:'Каталог песен',exact:true}).click();
      const catalog = phone.getByRole('dialog',{name:'Каталог песен'});
      const body = catalog.getByRole('region',{name:'Результаты поиска песен'});
      await catalog.getByText('Каталог 20',{exact:true}).waitFor();
      await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await catalog.getByRole('alert').getByText('Ошибка загрузки').waitFor();
      assert.equal(await catalog.locator('article').count(),20);
      await catalog.getByRole('button',{name:'Повторить загрузку'}).click();
      await catalog.getByText('Каталог 40',{exact:true}).waitFor();
      await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await catalog.getByText('Каталог 60',{exact:true}).waitFor();
      await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await catalog.getByText('Каталог 70',{exact:true}).waitFor();
      assert.equal(await catalog.locator('article').count(),70);
      assert.deepEqual(loadedOffsets,[0,20,20,40,60]);
      assert.equal(categoryRequests,1);
      assert.equal(await catalog.getByRole('button',{name:'Дальше',exact:true}).count(),0);
      await catalog.getByLabel('Категория каталога').selectOption('Рок');
      assert.equal(await catalog.locator('article').count(),70,'Previous results remain visible until the new response');
      await catalog.getByText('Каталог 01',{exact:true}).waitFor({state:'detached'});
      assert.equal(await catalog.locator('article').count(),1);
      assert.equal(categoryRequests,1);
      await catalog.getByRole('button',{name:'Готово',exact:true}).click();
      categoryExists = false;
      await phone.getByRole('button',{name:'Каталог песен',exact:true}).click();
      await catalog.getByText('Каталог 01',{exact:true}).waitFor();
      assert.equal(await catalog.getByLabel('Категория каталога').inputValue(),'');
    } finally { await phone.close(); }
  }

  {
    const song = { youtubeId:'12345678901', title:'Synthetic catalog song', artist:'Test artist', metadata:{}, mine:true };
    const game = (id, title) => ({ ...legacy, id, title });

    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport:{width,height:844}, isMobile:width<500, hasTouch:width<500 });
      try {
        await page.route('**/api/sets', r => r.fulfill({ json:{ games:[
          game('one','Saved game A'), game('two','Saved game B'), game('three','Saved game C'), sharedGame,
        ],user,googleConfigured:true } }));
        await page.route('**/api/history', r => r.fulfill({ json:{games:[]} }));
        await page.route('**/api/song-library?*', r => r.fulfill({ json:{ songs:[
          song, { ...song, youtubeId:'not_in_game', title:'Unused synthetic song', mine:false },
        ], nextCursor:null } }));
        await page.route('**/api/song-library/categories?*', r => r.fulfill({ json:{categories:[]} }));
        await page.goto(origin+'/admin');
        await page.getByRole('button',{name:'Каталог песен',exact:true}).click();
        const dialog = page.getByRole('dialog',{name:'Каталог песен'});
        await dialog.getByText(song.title,{exact:true}).waitFor();
        const usage = dialog.getByText('В моих играх (3)', {exact:true});
        if (width < 900) {
          assert.equal(await usage.isVisible(),false,'Usage should not change the phone layout');
        } else {
          await usage.click();
          for (const title of ['Saved game A','Saved game B','Saved game C']) {
            await dialog.getByText(title,{exact:true}).waitFor();
          }
          assert.equal(await dialog.getByText(sharedGame.title,{exact:true}).count(),0);
          await dialog.getByText('В моих играх: пока нет',{exact:true}).waitFor();
        }
      } finally { await page.close(); }
    }
  }

  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport:{width,height:720}, isMobile:width<500, hasTouch:width<500 });
    const mobile = width<500;
    await page.route('**/api/sets', r => r.fulfill({ json:{ games:[sharedGame, legacy], user, googleConfigured:true } }));
    await page.route('**/api/history', r => r.fulfill({ json:{games:[],nextOffset:null} }));
    try {
      await page.goto(origin+'/admin');
      await page.getByRole('heading',{name:sharedGame.title,exact:true}).waitFor();
      assert.equal(await page.getByRole('heading',{name:legacy.title,exact:true}).count(),0);
      const nav = page.getByRole('navigation',{name:'Главная навигация'});
      const toggle = page.getByRole('button',{name:'Открыть меню'});
      if (mobile) {
        assert.equal(await nav.isVisible(),false);
        await toggle.click();
        assert.equal(await nav.isVisible(),true);
        await page.keyboard.press('Escape');
        assert.equal(await nav.isVisible(),false);
        await toggle.click();
        const box = await nav.boundingBox();
        assert.ok(box && box.x>=0 && box.x+box.width<=width,'Mobile navigation must stay on-screen');
      }
      await nav.getByRole('link',{name:'Мои игры',exact:true}).click();
      await page.waitForURL('**/admin/my-games');
      await page.getByRole('heading',{name:legacy.title,exact:true}).waitFor();
      assert.equal(await page.getByRole('heading',{name:sharedGame.title,exact:true}).count(),0);
      assert.equal(await page.locator('#my-rooms:visible').count(),0);
      if (mobile) {
        assert.equal(await nav.isVisible(),false);
        await toggle.click();
      }
      assert.equal(await nav.getByRole('link',{name:'Мои игры',exact:true}).getAttribute('aria-current'),'page');
      await nav.getByRole('link',{name:'Мои комнаты',exact:true}).click();
      await page.waitForURL('**/admin#my-rooms');
      await page.getByRole('heading',{name:'Мои комнаты',exact:true}).waitFor();
      assert.equal(await page.getByRole('heading',{name:legacy.title,exact:true}).count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),'No horizontal overflow');
    } finally { await page.close(); }
  }
  {
    const guest = await browser.newPage({viewport:{width:375,height:720}});
    await guest.route('**/api/sets', r => r.fulfill({json:{games:[sharedGame],user:null,googleConfigured:true}}));
    try {
      await guest.goto(origin+'/admin/my-games');
      await guest.getByRole('heading',{name:'Мои игры',exact:true}).waitFor();
      assert.equal(await guest.getByRole('button',{name:'+ Создать игру',exact:true}).isDisabled(),true);
      await guest.getByRole('button',{name:'Открыть меню'}).click();
      assert.equal(await guest.getByRole('button',{name:'Войти через Google',exact:true}).isVisible(),true);
    } finally { await guest.close(); }
  }

  for (const width of [320,375,393,430,1280]) {
    const page = await browser.newPage({ viewport:{width,height:844}, isMobile:width<500, hasTouch:width<500 });
    let calls=0, hintCalls=0, closed=0, saved;
    const mobile = width < 500;
    const savedTitle = mobile ? 'Edited on mobile' : 'Song 1';
    const brief='Знакомые хиты 2000-х для друзей';
    await page.route('**/api/sets', async route => {
      if (route.request().method()==='GET') return route.fulfill({ json:{games:[sharedGame,legacy],user,googleConfigured:true} });
      const data=route.request().postDataJSON();
      assert.equal(data.action,'saveAndStart');
      assert.equal(data.music_brief,brief);
      assert.equal(data.songs.length,3);
      assert.equal(data.songs[0].title,savedTitle);
      assert.deepEqual(data.songs.map(song=>[song.category,song.points,song.introHint]),[
        ['Дискотека',60,'Ручная подсказка'],['Дискотека',20,'Шутка 2'],['Рок-вечер',30,'Шутка 3'],
      ]);
      assert.deepEqual(data.songs.map(song=>song.hints),[mobile?[]:['Новая подсказка'],['Шутка 2'],['Шутка 3']]);
      assert.deepEqual(data.songs.map(song=>Boolean(song.hintSourceUrl)),[!mobile,true,true]);
      assert.equal(data.categories.length,2);
      assert.ok(data.requestId);
      saved=data;
      return route.fulfill({ json:{room:'ABC123',token:'test-token'} });
    });
    await page.route('**/api/history', route=>route.fulfill({json:{games:[]}}));
    await page.route('**/api/categories', async route=>{
      const data=route.request().postDataJSON();
      assert.equal(data.musicBrief,brief);
      return route.fulfill({json:{categories:[{title:'Дискотека',musicBrief:'Танцевальные хиты'},{title:'Рок-вечер',musicBrief:'Известные рок-песни'}],missing:4}});
    });
    await page.route('**/api/generate', async route=>{
      const data=route.request().postDataJSON();
      calls++;
      assert.equal(data.prompt,brief);
      assert.ok(data.workflowId);
      assert.equal(data.category,calls===1?'Дискотека':'Рок-вечер');
      assert.equal(data.count,calls===1?2:1);
      assert.equal(data.existingSongs.length,calls===1?0:2);
      const offset=calls===1?0:2;
      return route.fulfill({json:{songs:Array.from({length:data.count},(_,i)=>({title:'Song '+(offset+i+1),artist:'Artist '+(offset+i+1),points:offset+i===0?60:undefined,youtubeId:String(offset+i+1).padStart(11,'0')}))}});
    });
    await page.route('**/api/hints', async route=>{
      const data=route.request().postDataJSON();
      hintCalls++;
      assert.equal(data.songs.length,hintCalls===1?3:1);
      assert.equal(data.style,'ironic');
      assert.equal(Boolean(data.workflowId),hintCalls===1);
      const events=[{type:'batch',songs:data.songs.map((_,index)=>({index,hints:[hintCalls===1?'Шутка '+(index+1):'Новая подсказка'],sourceUrl:'https://www.theguardian.com/music/2024/01/01/example',needsReview:true}))},{type:'done'}];
      return route.fulfill({contentType:'application/x-ndjson; charset=utf-8',body:events.map(event=>JSON.stringify(event)).join('\n')+'\n'});
    });
    await page.route('**/api/generation-session',route=>{closed++;return route.fulfill({json:{ok:true}})});
    await page.route('**/api/game**',route=>route.fulfill({json:{error:'Mock room'},status:404}));
    await page.route('https://www.youtube.com/embed/**', route=>route.fulfill({ contentType:'text/html', body:'<!doctype html><title>Mock video</title>' }));
    await page.goto(origin+'/admin');
    await page.getByRole('button',{name:'Посмотреть песни',exact:true}).click();
    const mobileSongs = page.locator('.mobile-song-list');
    const desktopSongs = page.locator('.table-scroll');
    assert.equal(await mobileSongs.isVisible(), mobile);
    assert.equal(await desktopSongs.isVisible(), !mobile);
    const sharedCard = mobileSongs.locator('.mobile-song-card').first();
    const sharedDetails = sharedCard.locator('details');
    const openSharedPreview = mobile
      ? sharedCard.getByRole('button',{name:'Посмотреть видео: Shared song',exact:true})
      : desktopSongs.getByRole('button',{name:'▶ Посмотреть',exact:true}).first();
    if (mobile) {
      assert.equal(await sharedDetails.getAttribute('open'), null);
      const rect = await openSharedPreview.boundingBox();
      assert.ok(rect && rect.width >= 44 && rect.height >= 44 && rect.x >= 0 && rect.x + rect.width <= width,
        'Preview must be reachable at '+width+'px');
    }
    await openSharedPreview.click();
    const modal = page.getByRole('dialog',{name:'Предпросмотр видео'});
    await modal.waitFor();
    assert.equal(await modal.locator('iframe').getAttribute('src'),
      'https://www.youtube.com/embed/12345678901?start=12&playsinline=1');
    await modal.getByRole('button',{name:'Закрыть'}).click();
    await modal.waitFor({state:'hidden'});
    if (mobile) {
      assert.equal(await sharedDetails.getAttribute('open'), null);
      const noVideo = mobileSongs.locator('.mobile-song-card').nth(1);
      assert.equal(await noVideo.getByRole('button',{name:/Посмотреть видео/}).count(), 0);
      await noVideo.locator('summary').click();
      assert.equal(await noVideo.getByRole('link',{name:'Найти видео'}).isVisible(), true);
      assert.equal(await noVideo.getByRole('textbox',{name:'Название',exact:true}).isDisabled(), true);
    }
    await page.getByRole('button',{name:'← Все игры'}).click();
    await page.goto(origin+'/admin/my-games');
    await page.getByRole('button',{name:'Редактировать',exact:true}).click();
    await page.getByRole('heading',{name:'Старая игра',exact:true}).waitFor();
    assert.equal(await page.getByRole('textbox',{name:'Общий музыкальный запрос'}).inputValue(),'');
    await page.getByRole('button',{name:'← Мои игры'}).click();
    await page.getByRole('button',{name:'+ Создать игру',exact:true}).click();
    await page.getByRole('textbox',{name:'Название игры'}).fill('Новая тестовая игра');
    const generate=page.getByRole('button',{name:/Подобрать.*песен и подсказки/});
    assert.equal(await generate.isDisabled(),true);
    await page.getByRole('textbox',{name:'Общий музыкальный запрос'}).fill(brief);
    await page.getByRole('button',{name:'Предложить категории'}).click();
    await page.getByRole('button',{name:'+ Выбрать',exact:true}).first().click();
    await page.getByRole('button',{name:'+ Выбрать',exact:true}).first().click();
    const dance=page.locator('.manual-category-card').filter({has:page.getByText('Дискотека',{exact:true})});
    const rock=page.locator('.manual-category-card').filter({has:page.getByText('Рок-вечер',{exact:true})});
    await dance.getByRole('spinbutton',{name:'Всего песен'}).fill('2');
    await dance.getByRole('spinbutton',{name:'Баллы без оценки AI'}).fill('20');
    await rock.getByRole('spinbutton',{name:'Всего песен'}).fill('1');
    await rock.getByRole('spinbutton',{name:'Баллы без оценки AI'}).fill('30');
    await page.getByText('Настройки шуток (необязательно)',{exact:true}).click();
    await page.getByRole('button',{name:/С иронией/}).click();
    assert.equal(await generate.isDisabled(),false);
    const clipped=await page.locator('.manual-generation').evaluate(element=>{
      const width=document.documentElement.clientWidth;
      return [...element.querySelectorAll('button,input,textarea,.manual-category-card')].filter(el=>{
        const r=el.getBoundingClientRect();
        return r.width>0 && r.height>0 && (r.left < -1 || r.right > width+1);
      }).map(el=>el.textContent || el.getAttribute('aria-label') || el.tagName);
    });
    assert.deepEqual(clipped,[], 'Horizontal overflow at '+width+'px');
    await generate.click();
    await page.getByText('Добавлено 3 из 3 песен. Готовых подсказок: 3.',{exact:true}).waitFor();
    assert.equal(calls,2);
    assert.equal(hintCalls,1);
    assert.equal(closed,1);
    const firstHint=page.getByRole('textbox',{name:'Подсказка к песне 1',exact:true});
    const firstHintEditor=page.locator('.hint-editor').filter({has:firstHint});
    assert.equal(await firstHint.inputValue(),'Шутка 1');
    assert.equal(await firstHintEditor.getByRole('link',{name:'Источник подсказки',exact:true}).getAttribute('href'),'https://www.theguardian.com/music/2024/01/01/example');
    assert.equal(await firstHintEditor.getByRole('group',{name:/Варианты/}).count(),0);
    await firstHint.fill('Ручная подсказка');
    await firstHintEditor.getByRole('button',{name:'✦ Сгенерировать подсказку',exact:true}).click();
    await firstHintEditor.getByText('Подсказка AI: Новая подсказка',{exact:true}).waitFor();
    assert.equal(await firstHint.inputValue(),'Ручная подсказка');
    assert.equal(hintCalls,2);
    await firstHintEditor.getByRole('button',{name:'Использовать подсказку AI',exact:true}).click();
    assert.equal(await firstHint.inputValue(),'Новая подсказка');
    await firstHint.fill('Ручная подсказка');
    if (mobile) {
      const editable = mobileSongs.locator('.mobile-song-card').first();
      await editable.getByRole('button',{name:'Посмотреть видео: Song 1',exact:true}).click();
      await modal.getByRole('button',{name:'Закрыть'}).click();
      assert.equal(await editable.locator('details').getAttribute('open'), null);
      await editable.locator('summary').click();
      const titleField = editable.getByRole('textbox',{name:'Название',exact:true});
      await titleField.press('ControlOrMeta+a');
      await titleField.pressSequentially(savedTitle);
      await editable.getByRole('button',{name:'Посмотреть видео: '+savedTitle,exact:true}).waitFor();
    }
    await page.getByRole('button',{name:'Сохранить и создать комнату'}).click();
    for(let i=0;i<20&&!saved;i++) await sleep(100);
    assert.ok(saved,'Save-and-start request was not sent');
    console.log('Manual editor browser smoke passed at '+width+'px');
    await page.close();
  }
  await testQuickHints(browser, origin);
  await testRoomTransport(browser, origin);
  await testPlayerAuction(browser, origin);
  await testPlayerEntry(browser, origin);
  await testHostAuction(browser, origin);
} finally {
  await browser?.close();
  server.kill();
}
