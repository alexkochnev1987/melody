import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsForDifficulty, generatedSongPoints } from './ai-game/difficulty.ts';
import { createGroundedReviewer, evidenceFromSearch } from './ai-game/hint-evidence.ts';
import { generateHintBatch } from './hint-pipeline.ts';

const tracks = [{ title: 'The Example', artist: 'Band', category: 'Рок' }, { title: 'Elsewhere', artist: 'Another Band', category: 'Поп' }];
const url = 'https://music.example/interview';
const excerpt = 'They recorded the drums in a stairwell to capture the echo.';
const hints = {
  first: 'Барабаны записали на лестнице ради эха.',
  second: 'За нужным отзвуком барабанщика отправили в лестничный пролёт.',
  third: 'Эхо для барабанов нашли на лестнице.',
};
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

test('a provider error is not retried per alternative and never falls back to invented facts', async () => {
  let searches = 0;
  let writes = 0;
  const reviewer = createGroundedReviewer({
    search: async () => { searches++; throw new Error('Unavailable'); },
    write: async () => { writes++; return [{index:0,hints}]; },
  });
  const result = await generateHintBatch(tracks,0,signal,reviewer);
  assert.equal(searches,1);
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
    write: async songs => {
      assert.deepEqual(songs.map(song=>[song.index,song.evidence.excerpt]),[[0,excerpt]]);
      return [{index:0,hints},{index:1,hints}];
    },
  });
  const result = await generateHintBatch(tracks,0,signal,reviewer);
  assert.equal(searches,1);
  assert.deepEqual(result.map(song=>song.hints),[Object.values(hints),[]]);
});
