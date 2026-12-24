import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { importSavedSongs } from './song-library-import';
import { songLibrarySchemaSql } from './song-library-schema';

test('backfill previews without writes, rejects mismatches, and can restart safely', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec('CREATE TABLE game_sets(id text PRIMARY KEY,owner_id text,songs jsonb);' + songLibrarySchemaSql);
  const fixture = (youtubeId: string, title: string) => ({ youtubeId, title, artist: 'Fixture Artist', points: 10 });
  await db.query('INSERT INTO game_sets VALUES ($1,$2,$3),($4,$5,$6)',
    ['a','user',JSON.stringify([fixture('test_song_1','Wrong title'), fixture('test_song_2','Wrong title')]),
     'b','user',JSON.stringify([fixture('test_song_1','Golden Hour'), fixture('test_song_3','Not available')])]);
  const videos = async (ids: readonly string[]) => new Map(ids.filter(id => id !== 'test_song_3')
    .map(id => [id, {title:'Golden Hour Official Video',channel:'Fixture Artist'}]));
  const options = {apiKey:'mock',apply:false,maxSets:10,after:''};
  const preview = await importSavedSongs(db,options,videos);
  assert.deepEqual([preview.uniqueIds,preview.eligible,preview.mismatch,preview.unavailable,preview.added],[3,1,1,1,0]);
  assert.equal((await db.query('SELECT youtube_id FROM song_library')).rows.length,0);
  assert.equal((await importSavedSongs(db,{...options,apply:true},videos)).added,1);
  assert.equal((await importSavedSongs(db,{...options,apply:true},videos)).added,0);
  assert.equal((await importSavedSongs(db,{...options,maxSets:1},videos)).nextAfter,'a');
  assert.equal((await db.query('SELECT id FROM game_sets')).rows.length,2);
});
