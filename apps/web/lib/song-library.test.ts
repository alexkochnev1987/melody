import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { catalogCandidates, confirmLibrarySong, listLibraryCategories, searchLibrary, syncSavedSongs, fetchLibraryVideoMetadata } from './song-library';
import { songLibrarySchemaSql } from './song-library-schema';

const first = 'test_song_1', second = 'test_song_2', third = 'test_song_3';
const track = (youtubeId: string, title = '100% Test') => ({ youtubeId, title, artist: 'Fixture Artist', points: 10, hints: ['private'] });

test('catalog accepts valid IDs once, discards unplayed draft entries and private fields', () => {
  assert.deepEqual(catalogCandidates([track(first),track(first,'Other'),track(''),track(second,'')]), [{ youtubeId: first, title: '100% Test', artist: 'Fixture Artist' }]);
});

test('YouTube verification requires processed, public and embeddable videos', async () => {
  let calls = 0;
  const fake = (async (input: URL) => {
    calls++;
    assert.equal(input.hostname,'www.googleapis.com');
    assert.equal(input.searchParams.get('part'),'status,snippet');
    return Response.json({ items: [
      { id: first, status: { privacyStatus:'public', embeddable: true, uploadStatus:'processed' } },
      { id: second, status: { privacyStatus:'unlisted', embeddable: true, uploadStatus:'processed' } },
      { id: third, status: { privacyStatus:'public', embeddable: false, uploadStatus:'processed' } },
    ] });
  }) as typeof fetch;
  assert.deepEqual([...(await fetchLibraryVideoMetadata([first,second,third],'fixture',fake)).keys()],[first]);
  assert.equal(calls,1);
});

test('save-derived catalog is deduplicated and previous tracks are scoped to the current account', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE TABLE game_sets(id text PRIMARY KEY,owner_id text,songs jsonb);' + songLibrarySchemaSql);
  await db.exec(songLibrarySchemaSql);
  await db.query('INSERT INTO game_sets VALUES ($1,$2,$3),($4,$5,$6)', ['a','alice',JSON.stringify([track(first),track(second)]),'b','bob',JSON.stringify([track(first,'Different'),track(third,'Other')])]);
  const verify = async (ids: readonly string[]) => new Map(ids.filter(id => id !== second).map(id => [id, { title: id === first ? '100% Test' : 'Other', channel: 'Fixture Artist' }]));
  await syncSavedSongs(db,'alice','a','key',verify);
  await syncSavedSongs(db,'bob','b','key',verify);
  const alice = await searchLibrary(db,'alice','',false,0);
  assert.deepEqual(alice.songs.map(s=>[s.youtubeId,s.mine]),[[first,true],[third,false]]);
  assert.equal((await searchLibrary(db,'bob','%',false,0)).songs[0]?.title,'100% Test');
  assert.equal((await searchLibrary(db,'alice','',true,0)).songs.length,1);
  assert.equal((await searchLibrary(db,'alice','',true,0)).songs[0]?.metadata.year,undefined);
  assert.deepEqual(await syncSavedSongs(db,'bob','a','key',verify),[]);
  await db.exec("UPDATE song_library SET verified_at=now()-interval '10 days'");
  assert.equal((await searchLibrary(db,'alice','',false,0)).songs.length,2);
  await assert.rejects(syncSavedSongs(db,'alice','a','key',async()=>{ throw new Error('YouTube down'); }));
  assert.equal((await db.query('SELECT youtube_id FROM song_library')).rows.length,2);
  assert.equal(await confirmLibrarySong(db, third, 'key', async () => new Set()), false);
  assert.deepEqual((await searchLibrary(db,'alice','',false,0)).songs.map(s=>s.youtubeId),[first]);
});

test('batch confirmation preserves fresh entries on provider outage and returns partial results', async t => {
  const { confirmLibrarySongs } = await import('./song-library');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE TABLE game_sets(id text PRIMARY KEY,owner_id text,songs jsonb);' + songLibrarySchemaSql);
  await db.query("INSERT INTO song_library VALUES ($1,'Fresh','Artist',now(),'{}'),($2,'Stale','Artist',now()-interval '2 days','{}')",[first,second]);
  const result = await confirmLibrarySongs(db,[first,second,third],'key',async ids=>{
    assert.deepEqual(ids,[second]);
    throw Error('YouTube outage');
  });
  assert.deepEqual(result,{verified:[first],unavailable:[third],retry:[second]});
  assert.equal((await db.query('SELECT youtube_id FROM song_library')).rows.length,2);
  assert.deepEqual(await confirmLibrarySongs(db,[first,second,third],'key',async()=>new Set()),{
    verified:[first],unavailable:[third,second],retry:[],
  });
});

test('category filters follow visible game sets and preserve cursor order across shared sort keys', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE TABLE game_sets(id text PRIMARY KEY,owner_id text,songs jsonb);' + songLibrarySchemaSql);
  const ids = Array.from({ length: 22 }, (_, index) => String(index).padStart(11, '0'));
  await db.query("INSERT INTO song_library (youtube_id,title,artist,verified_at) SELECT id,'Same title','Same artist',now() FROM unnest($1::text[]) id", [ids]);
  const publicTracks = ids.map(youtubeId => ({ youtubeId, category: 'Рок' }));
  await db.query("INSERT INTO game_sets VALUES ('public',NULL,$1),('alice','alice',$2),('bob','bob',$3)", [
    JSON.stringify([...publicTracks, { youtubeId: first, category: 'Непроверенные' }]),
    JSON.stringify([{ youtubeId: ids[0], category: 'Диско' }, { youtubeId: ids[0], category: 'Ретро' }]),
    JSON.stringify([{ youtubeId: ids[0], category: 'Личная категория' }]),
  ]);
  assert.deepEqual(new Set(await listLibraryCategories(db, 'alice', false)), new Set(['Рок', 'Диско', 'Ретро']));
  assert.deepEqual(new Set(await listLibraryCategories(db, 'alice', true)), new Set(['Диско', 'Ретро']));
  for (const category of ['Диско', 'Ретро']) {
    assert.deepEqual((await searchLibrary(db, 'alice', '', false, 0, undefined, category)).songs.map(song => song.youtubeId), [ids[0]]);
  }
  assert.deepEqual((await searchLibrary(db, 'alice', '', false, 0, undefined, 'Личная категория')).songs, []);
  assert.deepEqual((await searchLibrary(db, 'alice', '', true, 0, undefined, 'Рок')).songs, []);

  const firstPage = await searchLibrary(db, 'alice', '', false, 0, undefined, 'Рок');
  assert.deepEqual(firstPage.songs.map(song => song.youtubeId), ids.slice(0, 20));
  assert.ok(firstPage.nextCursor);
  const lastPage = await searchLibrary(db, 'alice', '', false, 0, undefined, 'Рок', firstPage.nextCursor);
  assert.deepEqual(lastPage.songs.map(song => song.youtubeId), ids.slice(20));
  assert.equal(lastPage.nextCursor, null);
});
