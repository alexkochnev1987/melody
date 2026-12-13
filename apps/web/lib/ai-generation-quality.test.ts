import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsForDifficulty, generatedSongPoints } from './ai-game/difficulty.ts';
import { createGroundedReviewer, evidenceFromSearch } from './ai-game/hint-evidence.ts';
import { evidenceContext, fetchEvidenceContext, publisherSourceUrl } from './ai-game/hint-evidence-fetch.ts';
import { generateHintBatch } from './hint-pipeline.ts';

const tracks = [{ title: 'The Example', artist: 'Band', category: 'Рок' }, { title: 'Elsewhere', artist: 'Another Band', category: 'Поп' }];
const url = 'https://www.theguardian.com/music/example';
const excerpt = 'They recorded the drums in a stairwell to capture the echo.';
const verifiedHtml = `<article><p>Band's The Example. ${excerpt}</p></article>`;
const response = (html: string) => new Response(html, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
const hint = 'Барабаны записали на лестнице ради эха.';
const signal = new AbortController().signal;

test('model uncertainty and malformed scores use deliberate defaults', () => {
  for (let i = 1; i <= 10; i++) assert.equal(pointsForDifficulty(i), i * 10);
  for (const value of [null, undefined, '5', NaN, 0, 101, 2.5]) {
    assert.equal(pointsForDifficulty(value), null);
  }
  assert.equal(generatedSongPoints(70, 20), 70);
  assert.equal(generatedSongPoints(undefined, 20), 20);
  assert.equal(generatedSongPoints(7.5), 50);
  assert.equal(generatedSongPoints(120), 50);
  assert.equal(generatedSongPoints(null, 300), 100);
  assert.equal(generatedSongPoints(null, 0), 10);
  assert.equal(generatedSongPoints(null, NaN), 50);
});

test('accepts exact source evidence but rejects other paths, placeholder sources, duplicates and blank excerpts', () => {
  const songs = tracks.map((track,index) => ({ index, ...track }));
  const candidate = { index:0, sourceUrl:url, excerpt };
  assert.deepEqual([...evidenceFromSearch(songs,[candidate],[url+'#section'])], [[0,{url,excerpt}]]);
  assert.equal(evidenceFromSearch(songs,[candidate],[]).size,0);
  assert.equal(evidenceFromSearch(songs,[candidate],[url+'/other']).size,0);
  assert.equal(evidenceFromSearch(songs,[candidate,candidate],[url]).size,0);
  assert.equal(evidenceFromSearch(songs,[{...candidate,excerpt:'   '}],[url]).size,0);
  assert.equal(evidenceFromSearch(songs,[{...candidate,sourceUrl:'https://music.example/'}],['https://music.example/']).size,0);
});

test('provider errors retry within the bounded budget and never fall back to invented facts', async () => {
  let searches = 0;
  let writes = 0;
  const reviewer = createGroundedReviewer({
    search: async () => { searches++; throw new Error('Unavailable'); },
    fetchContext: async () => { assert.fail('No evidence to fetch'); },
    write: async () => { writes++; return [{index:0,hint}]; },
    verify: async () => { assert.fail('There is no draft to verify'); },
  });
  const result = await generateHintBatch(tracks,0,signal,reviewer);
  assert.equal(searches,3);
  assert.equal(writes,0);
  assert.deepEqual(result.map(song=>song.hints),[[],[]]);
  assert.ok(result.every(song=>song.warning));
});

test('editor gets only actual evidence and cannot introduce another song’s hint', async () => {
  let searches = 0;
  const reviewer = createGroundedReviewer({
    search: async () => {
      searches++;
      return {candidates:[{index:0,sourceUrl:url,excerpt},{index:1,sourceUrl:'https://music.example/invented',excerpt}],sourceUrls:[url]};
    },
    fetchContext: async (target, quoted, abort) => fetchEvidenceContext(target, quoted, abort, async () => response(verifiedHtml)),
    write: async songs => {
      assert.deepEqual(songs.map(song=>[song.index,song.evidence.excerpt]),[[0,excerpt]]);
      return [{index:0,hint},{index:1,hint}];
    },
    verify: async songs => {
      assert.deepEqual(songs.map(song=>song.index),[0]);
      return [{index:0,supported:true}];
    },
  });
  const result = await generateHintBatch(tracks,0,signal,reviewer);
  assert.equal(searches,1);
  assert.deepEqual(result.map(song=>song.hints),[[hint],[]]);
  assert.equal(result[0].sourceUrl,url);
  assert.equal(result[1].sourceUrl,undefined);
  assert.equal(JSON.stringify(result).includes(excerpt),false);
});

test('publisher verification accepts visible quotes, not scripts, navigation or hidden elements', () => {
  assert.match(evidenceContext(verifiedHtml, excerpt) ?? '', /The Example/);
  assert.ok(evidenceContext('<p>They recorded the drums&nbsp;in a <em>stairwell</em> to capture the echo.</p>', excerpt));
  assert.equal(evidenceContext(`<script>var mock="<p>${excerpt}</p>"</script><nav>${excerpt}</nav><div hidden><p>${excerpt}</p></div><p>not evidence</p>`, excerpt),undefined);
  assert.equal(evidenceContext(`<p aria-hidden="true">${excerpt}</p><p style="display: none">${excerpt}</p>`, excerpt),undefined);
  assert.equal(evidenceContext(verifiedHtml, 'A fact with a completely different quote that never appeared.'),undefined);
});

test('article fetch rejects credentials, spoofed hosts, redirects, oversized and non-HTML responses', async () => {
  for (const bad of [
    'https://www.theguardian.com.evil.example/story',
    'https://www.theguardian.com@127.0.0.1/story',
    'https://user@www.theguardian.com/story',
    'https://www.theguardian.com:8443/story',
    'https://www.theguardian.com/#story',
    'http://www.theguardian.com/story',
  ]) {
    assert.equal(publisherSourceUrl(bad),undefined);
    assert.equal(await fetchEvidenceContext(bad, excerpt, signal, async () => assert.fail('Blocked source was fetched')),undefined);
  }

  assert.equal(publisherSourceUrl(url+'?campaign=example#caption'), url);
  const redirect = await fetchEvidenceContext(url, excerpt, signal, async (input, options) => {
    assert.equal(input,url);
    assert.equal(options?.redirect,'error');
    assert.equal(options?.credentials,'omit');
    assert.ok(options?.signal);
    return new Response(null,{status:302,headers:{Location:'https://example.com/'}});
  });
  assert.equal(redirect,undefined);
  assert.equal(await fetchEvidenceContext(url, excerpt, signal, async () => new Response(verifiedHtml,{headers:{'Content-Type':'text/plain'}})),undefined);
  assert.equal(await fetchEvidenceContext(url, excerpt, signal, async () => response(verifiedHtml+' '.repeat(1_500_001))),undefined);
  const abort = new AbortController();
  abort.abort();
  assert.equal(await fetchEvidenceContext(url, excerpt, abort.signal, async () => assert.fail('Aborted source was fetched')),undefined);
});

test('a real citation with a fabricated quote is excluded and unverified new details never leave the pipeline', async () => {
  let verificationCalls=0;
  let fetched=0;
  const reviewer=createGroundedReviewer({
    search:async () => ({candidates:[
      {index:0,sourceUrl:url,excerpt},
      {index:1,sourceUrl:url,excerpt:'They recorded the vocals over a telephone, during a tour.'},
    ],sourceUrls:[url]}),
    fetchContext: async (target, quoted, abort) => {
      fetched++;
      return fetchEvidenceContext(target, quoted, abort, async () => response(verifiedHtml));
    },
    write:async songs => {
      assert.deepEqual(songs.map(song=>song.index),[0]);
      return [{index:0,hint:'Барабаны записали на лестнице во время пожара.'}];
    },
    verify:async songs => {
      verificationCalls++;
      assert.match(songs[0].hint,/пожара/);
      assert.match(songs[0].evidence.context,/stairwell/);
      return [{index:0,supported:false}];
    },
  });
  const result=await generateHintBatch(tracks,0,signal,reviewer);
  assert.equal(fetched,2,'Wording retries should not fetch the same sources again');
  assert.equal(verificationCalls,3);
  assert.deepEqual(result.map(song=>[song.hints,song.sourceUrl]),[[[],undefined],[[],undefined]]);
});

test('a transient search failure can recover without repeating verified work', async () => {
  let searches = 0;
  let writes = 0;
  const reviewer = createGroundedReviewer({
    search: async () => {
      if (++searches === 1) throw new Error('Temporary provider failure');
      return { candidates: [{ index: 0, sourceUrl: url, excerpt }], sourceUrls: [url] };
    },
    fetchContext: async () => 'Band’s The Example. ' + excerpt,
    write: async () => { writes++; return [{ index: 0, hint }]; },
    verify: async () => [{ index: 0, supported: true }],
  });
  const result = await generateHintBatch(tracks.slice(0, 1), 0, signal, reviewer);
  assert.equal(searches, 2);
  assert.equal(writes, 1);
  assert.deepEqual(result[0].hints, [hint]);
});
