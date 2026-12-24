import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { catalogCandidates, confirmLibrarySong, searchLibrary, syncSavedSongs, fetchLibraryVideoMetadata } from './song-library';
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
  await db.exec('CREATE TABLE game_sets(id text PRIMARY KEY,owner_id text,songs jsonb,updated_at timestamptz NOT NULL DEFAULT now());' + songLibrarySchemaSql);
  await db.exec(songLibrarySchemaSql);
  await db.query('INSERT INTO game_sets(id,owner_id,songs) VALUES ($1,$2,$3),($4,$5,$6)', ['a','alice',JSON.stringify([track(first),track(second)]),'b','bob',JSON.stringify([track(first,'Different'),track(third,'Other')])]);
  const verify = async (ids: readonly string[]) => new Map(ids.filter(id => id !== second).map(id => [id, { title: id === first ? '100% Test' : 'Other', channel: 'Fixture Artist' }]));
  await syncSavedSongs(db,'alice','a','key',verify);
  await syncSavedSongs(db,'bob','b','key',verify);
  const alice = await searchLibrary(db,'alice','',false,0);
  assert.deepEqual(alice.songs.map(s=>[s.youtubeId,s.mine]),[[first,true],[third,false]]);
  assert.equal((await searchLibrary(db,'bob','%',false,0)).songs[0]?.title,'100% Test');
  assert.equal((await searchLibrary(db,'alice','',true,0)).songs.length,2);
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
  await db.exec('CREATE TABLE game_sets(id text PRIMARY KEY,owner_id text,songs jsonb,updated_at timestamptz NOT NULL DEFAULT now());' + songLibrarySchemaSql);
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

test('personal songs show before import, without leaking another owner’s tracks to the catalog', async t => {
  const { confirmOwnedLibrarySongs } = await import('./song-library');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE TABLE game_sets(id text PRIMARY KEY,owner_id text,songs jsonb,updated_at timestamptz DEFAULT now());' + songLibrarySchemaSql);
  await db.query('INSERT INTO game_sets(id,owner_id,songs) VALUES ($1,$2,$3),($4,$5,$6)',
    ['a','alice',JSON.stringify([track(first)]),'b','bob',JSON.stringify([track(second,'Private song')])]);
  assert.deepEqual((await searchLibrary(db,'alice','',false,0)).songs,[]);
  assert.deepEqual((await searchLibrary(db,'alice','',true,0)).songs.map(s=>[s.youtubeId,s.pending]),[[first,true]]);
  const result = await confirmOwnedLibrarySongs(db,'alice',[first,second],'key',async ids=>{
    assert.deepEqual(ids,[first]);
    return new Map([[first,{title:'100% Test Official Video',channel:'Fixture Artist'}]]);
  });
  assert.deepEqual(result,{verified:[first],unavailable:[second],retry:[]});
  assert.equal((await db.query('SELECT youtube_id FROM song_library')).rows.length,0);
});
