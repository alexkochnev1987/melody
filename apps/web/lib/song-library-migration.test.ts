import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { ensureSongLibrarySchema } from './song-library-schema';

test('song library migration can run twice without changing existing games or rooms', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      CREATE TABLE game_sets (id text PRIMARY KEY, owner_id text, songs jsonb NOT NULL);
      CREATE TABLE rooms (id text PRIMARY KEY, state jsonb NOT NULL);
      INSERT INTO game_sets VALUES ('old','owner','[{"title":"Existing song"}]');
      INSERT INTO rooms VALUES ('room','{"status":"lobby"}');
    `);
    const client = {
      async query(sql: string) {
        if (sql.includes('CREATE TABLE')) { await db.exec(sql); return { rows: [] }; }
        return db.query<{ ready: boolean }>(sql);
      },
    };
    await ensureSongLibrarySchema(client);
    await db.query("INSERT INTO song_library(youtube_id,title,artist,verified_at) VALUES ('test_song_1','Song','Artist',now())");
    await ensureSongLibrarySchema(client);
    assert.deepEqual((await db.query('SELECT songs FROM game_sets')).rows, [{ songs: [{ title: 'Existing song' }] }]);
    assert.deepEqual((await db.query('SELECT state FROM rooms')).rows, [{ state: { status: 'lobby' } }]);
    assert.deepEqual((await db.query('SELECT youtube_id, metadata FROM song_library')).rows, [{ youtube_id: 'test_song_1', metadata: {} }]);
    await assert.rejects(db.query("INSERT INTO song_library(youtube_id,title,artist,verified_at) VALUES ('test_song_1','Song','Artist',now())"), /unique/);
  } finally { await db.close(); }
});
