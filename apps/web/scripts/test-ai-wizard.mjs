import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { initialWizardState, applyWizardConfig, normalizeSuggestions, nextWizardStep } from '../lib/ai-game/wizard-model.ts';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const origin='http://127.0.0.1:3102';
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3102'],{stdio:'inherit'});
let browser;
try{
  let ready=false;
  for(let i=0;i<100;i++){try{if((await fetch(origin+'/admin/ai-game')).ok){ready=true;break;}}catch{}if(server.exitCode!==null)break;await sleep(200);}
  assert.ok(ready);
  browser=await chromium.launch({headless:true});
  for(const {width,partial} of [{width:320,partial:true},...[320,375,393,430,1280].map(width=>({width,partial:false}))]){
    const page=await browser.newPage({viewport:{width,height:844},isMobile:width<500,hasTouch:width<500});
    let draft=null,publication=null,steps=0;
    let previewLoads=0;
    // Never play or download external media in automated tests.
    await page.route('https://www.youtube.com/embed/**',route=>{previewLoads++;return route.fulfill({contentType:'text/html',body:'<p>Test video placeholder</p>'});});
    const brief='Хиты 2000-х для друзей';
    const bump=state=>{draft={...draft,revision:draft.revision+1,state};return draft;};
    await page.route('**/api/ai-game',async route=>{
      if(route.request().method()==='GET')return route.fulfill({json:{draft,...(publication?{publication}:{})}});
      const a=route.request().postDataJSON();
      if(a.action==='create'){draft={id:crypto.randomUUID(),revision:0,state:structuredClone(initialWizardState)};return route.fulfill({json:{draft}});}
      assert.equal(a.id,draft.id);assert.equal(a.revision,draft.revision);
      let state=draft.state,warning='';
      switch(a.action){
        case 'save':state=applyWizardConfig(state,a.state,a.discardChanged);break;
        case 'dialogue':assert.equal(state.musicBrief,brief);state={...state,dialogue:{questions:['Какие языки?'],answers:['']}};break;
        case 'refine':assert.deepEqual(a.answers,['Русский и английский']);state={...state,title:'Вечеринка',musicBrief:brief+'; русский и английский',dialogue:{...state.dialogue,answers:a.answers}};break;
        case 'categories':state=normalizeSuggestions(state,[{title:'Рок',musicBrief:'Рок-хиты'}]);break;
        case 'confirm':state={...state,confirmed:true};break;
        case 'next':{
          const step=nextWizardStep(state);assert.ok(step);steps++;
          if(step.kind==='songs'){
            state={...state,calls:state.calls+1,tracks:[...state.tracks,{id:crypto.randomUUID(),categoryId:step.categoryId,title:'Song',artist:'Band',youtubeId:'12345678901',points:70,startSeconds:0,hints:[],introHint:'',verification:'verified',hintAttempts:0}]};
            if(partial)state.tracks.push({...state.tracks[0],id:crypto.randomUUID(),title:'Missing video',youtubeId:'',verification:'missing'});
            warning='Сохранено. Можно продолжить.';
          }else state={...state,calls:state.calls+1,tracks:state.tracks.map(t=>({...t,hints:['Шутка 1'],introHint:'Шутка 1',hintSourceUrl:'https://www.theguardian.com/music/2024/01/01/example'}))};
          break;
        }
        case 'editTrack':state={...state,tracks:state.tracks.map(t=>t.id===a.trackId?{...t,...a.track}:t),review:null};break;
        case 'review':state={...state,review:{summary:'Подборка соответствует запросу.',issues:[]}};break;
        case 'publish':assert.equal(a.acknowledged,true);if(partial){assert.equal(state.review,null);assert.equal(state.tracks[0].introHint,'');}else{assert.ok(state.review);assert.equal(state.tracks[0].introHint,'Шутка 2');}publication={setId:draft.id};draft=null;return route.fulfill({json:{draft,publication}});
        default:throw Error('Unexpected '+a.action);
      }
      bump(state);return route.fulfill({json:{draft,warning}});
    });
    await page.goto(origin+'/admin/ai-game');
    await page.getByRole('button',{name:'Создать AI-черновик'}).click();
    await page.getByRole('textbox',{name:'Музыкальный запрос'}).fill(brief);
    await page.getByRole('button',{name:'Уточнить запрос с AI'}).click();
    await page.getByRole('textbox',{name:'Какие языки?'}).fill('Русский и английский');
    await page.getByRole('button',{name:'Сформировать итоговый запрос'}).click();
    await page.getByRole('button',{name:'Предложить категории',exact:true}).click();
    await page.getByRole('spinbutton',{name:'Песен',exact:true}).fill(partial?'3':'1');
    await page.getByRole('spinbutton',{name:'Баллы вручную или без оценки AI'}).fill('20');
    await page.getByRole('button',{name:'Подтвердить структуру'}).click();
    await page.getByRole('button',{name:'Начать генерацию'}).click();
    await page.getByText('Сохранено. Можно продолжить.',{exact:true}).waitFor();
    assert.equal(steps,1);
    if(partial){
      await page.reload();
      const save=page.getByRole('button',{name:'Сохранить готовую игру'});
      await page.getByText('Рок: 1 из 3 песен будут сохранены.',{exact:true}).waitFor();
      await page.getByText(/Песни без корректного YouTube ID/).waitFor();
      assert.equal(await save.isDisabled(),true);
      await page.getByRole('checkbox',{name:/Я согласен сохранить игру без песен/}).check();
      assert.equal(await save.isEnabled(),true);
      await save.click();
      await page.getByRole('heading',{name:'Игра сохранена'}).waitFor();
      console.log('Partial AI wizard browser smoke passed at '+width+'px');
      await page.close();
      continue;
    }
    await page.reload();
    await page.getByRole('button',{name:'Продолжить генерацию'}).click();
    const category=page.getByText('Рок · 1/1 песен',{exact:true});
    await category.click();
    const frame=page.locator('iframe[title="Предпросмотр Song"]');
    assert.equal(await frame.count(),0);
    assert.equal(previewLoads,0);
    await page.getByText('▶ Проверить видео',{exact:true}).click();
    await frame.waitFor();
    assert.match(await frame.getAttribute('src'),/embed\/12345678901\?start=0&playsinline=1/);
    await page.frameLocator('iframe[title="Предпросмотр Song"]').getByText('Test video placeholder').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await category.click();
    await frame.waitFor({state:'detached'});
    await category.click();
    await page.getByText('▶ Проверить видео',{exact:true}).click();
    await frame.waitFor();
    await page.getByText('Свернуть видео',{exact:true}).click();
    await frame.waitFor({state:'detached'});
    await page.getByRole('button',{name:'Изменить',exact:true}).click();
    await page.getByRole('spinbutton',{name:'Начало, сек.'}).fill('15');
    await page.getByText('▶ Проверить видео',{exact:true}).click();
    await frame.waitFor();
    assert.match(await frame.getAttribute('src'),/start=15&playsinline=1/);
    await page.getByRole('spinbutton',{name:'Начало, сек.'}).fill('0');
    await frame.waitFor({state:'detached'});
    const hintInput = page.getByRole('textbox',{name:'Подсказка перед мелодией'});
    assert.equal(await hintInput.inputValue(),'Шутка 1');
    const source=page.getByRole('link',{name:'Источник подсказки',exact:true});
    assert.equal(await source.getAttribute('href'),'https://www.theguardian.com/music/2024/01/01/example');
    assert.deepEqual(draft.state.tracks[0].hints,['Шутка 1']);
    assert.equal(await page.getByRole('button',{name:'Шутка 1',exact:true}).count(),0);
    await hintInput.fill('Шутка 2');
    assert.equal(await source.count(),0);
    await page.getByRole('button',{name:'Сохранить песню'}).click();
    await page.getByRole('button',{name:'Сохранить песню',exact:true}).waitFor({state:'hidden'});
    await page.locator('article p').filter({hasText:/^Шутка 2$/}).waitFor();
    assert.equal(draft.state.tracks[0].introHint,'Шутка 2');
    assert.equal(draft.state.tracks[0].points,70);
    assert.equal(await page.locator('details').filter({has:page.getByText('Рок · 1/1 песен',{exact:true})}).getAttribute('open'),'');
    const clipped=await page.locator('main').evaluate(el=>[...el.querySelectorAll('button,input,textarea,select')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&(r.left<-1||r.right>document.documentElement.clientWidth+1);}).map(e=>e.textContent||e.tagName));
    assert.deepEqual(clipped,[],'Horizontal overflow at '+width+'px');
    await page.getByRole('button',{name:'Проверить качество игры с AI'}).click();
    await page.getByText('Подборка соответствует запросу.',{exact:true}).waitFor();
    await page.getByRole('checkbox',{name:/Я проверил песни/}).check();
    await page.getByRole('button',{name:'Сохранить готовую игру'}).click();
    await page.getByRole('heading',{name:'Игра сохранена'}).waitFor();
    await page.reload();
    await page.getByRole('heading',{name:'Игра сохранена'}).waitFor();
    console.log('AI wizard browser smoke passed at '+width+'px');
    await page.close();
  }
  // Explicit independent track requests, complete out of order, retain both results and one failure.
  const page=await browser.newPage({viewport:{width:393,height:844},isMobile:true,hasTouch:true});
  const state=normalizeSuggestions({...initialWizardState,title:'Parallel test',musicBrief:'Music for party'},[{title:'Pop',musicBrief:'Party songs'}]);
  const tracks=Array.from({length:4},(_,i)=>({id:crypto.randomUUID(),categoryId:state.categories[0].id,title:'Old '+i,artist:'Fixture',youtubeId:'testvid000'+i,points:10,startSeconds:0,hints:[],introHint:'',verification:'verified',hintAttempts:0}));
  let draft={id:crypto.randomUUID(),revision:0,state:{...state,confirmed:true,tracks,calls:40}};
  const requests=new Map();
  await page.route('**/api/ai-game',async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{draft}});
    const a=route.request().postDataJSON();assert.ok(a.requestId);
    if(a.action==='addAITrack'){requests.set(`add:${a.categoryId}`,route);return;}
    assert.equal(a.action,'replaceTrack');assert.ok(a.expectedTrack.id===a.trackId);requests.set(a.trackId,route);
  });
  page.on('dialog',dialog=>dialog.accept());
  try{
    await page.goto(origin+'/admin/ai-game');
    await page.getByText('Pop · 4/5 песен',{exact:true}).click();
    const card=i=>page.locator('article').filter({hasText:'Old '+i+' — Fixture'});
    for(let i=0;i<3;i++)await card(i).getByRole('button',{name:'Заменить песню с AI'}).click();
    await page.getByText('Идёт поиск: 3 из 3',{exact:false}).waitFor();
    assert.equal(requests.size,3);
    assert.equal(await card(3).getByRole('button',{name:'Заменить песню с AI'}).isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'Сохранить готовую игру'}).isDisabled(),true);
    // Return a newer snapshot before an older response: it must never roll back the other replacement.
    draft={...draft,revision:1,state:{...draft.state,trackCalls:1,tracks:draft.state.tracks.map((t,i)=>i===0?{...t,title:'New 0'}:t)}};
    const previous=structuredClone(draft);
    draft={...draft,revision:2,state:{...draft.state,trackCalls:2,tracks:draft.state.tracks.map((t,i)=>i===1?{...t,title:'New 1'}:t)}};
    await requests.get(tracks[1].id).fulfill({json:{draft,warning:''}});
    await page.getByText('New 1 — Fixture',{exact:true}).waitFor();
    await requests.get(tracks[0].id).fulfill({json:{draft:previous,warning:''}});
    await page.getByText('Идёт поиск: 1 из 3',{exact:false}).waitFor();
    assert.equal(await page.getByText('New 0 — Fixture',{exact:true}).count(),1);
    assert.equal(await page.getByText('New 1 — Fixture',{exact:true}).count(),1);
    await requests.get(tracks[2].id).fulfill({json:{draft,warning:'Не нашли подходящую замену. Исходная песня сохранена.'}});
    await card(2).getByText(/Не нашли подходящую замену/).waitFor();
    assert.equal(await card(3).getByRole('button',{name:'Заменить песню с AI'}).isEnabled(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.getByRole('button',{name:'+ Добавить песню с AI',exact:true}).click();
    await page.getByText('Ищем новую песню для категории…',{exact:true}).waitFor();
    const addKey=`add:${tracks[0].categoryId}`;assert.ok(requests.has(addKey));
    draft={...draft,revision:3,state:{...draft.state,tracks:[...draft.state.tracks,{...tracks[0],id:crypto.randomUUID(),title:'Extra song',youtubeId:'extra000001'}]}};
    await requests.get(addKey).fulfill({json:{draft,warning:''}});
    await page.getByText('Extra song — Fixture',{exact:true}).waitFor();
    console.log('Parallel track browser smoke passed: 3 active, stale reply ignored, old song retained.');
  }finally{await page.close();}
}finally{await browser?.close();server.kill();}
