import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import type { DatabaseClient } from './db.ts';
import { schemaSql } from './schema.ts';
import { saveGameActionSchema, saveAndStartActionSchema, saveGameSnapshot } from './ai-game/game-set-store.ts';

test('saving and launching is atomic, retry is idempotent, and old saves preserve metadata', async () => {
  const pg = await PGlite.create();
  const db: DatabaseClient = {
    query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await pg.query(sql, params)).rows as T[] }),
    transaction: operation => pg.transaction(tx => operation({
      query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await tx.query(sql, params)).rows as T[] }),
    })),
  };
  try {
    await pg.exec(schemaSql);
    await pg.exec("INSERT INTO \"user\"(id,name,email) VALUES ('owner','Owner','owner@example.test'), ('other','Other','other@example.test')");
    const original = saveGameActionSchema.parse({
      action:'save', title:'Old', description:'', music_brief:'Хиты 2000-х',
      categories:[{title:'Пустая',musicBrief:'Зимние песни',targetCount:5,points:20}], starting_points:500, songs:[],
    });
    const saved = await saveGameSnapshot(db, 'owner', original);
    assert.equal(saved.status,201);
    assert.ok('id' in saved.value && saved.value.id);
    const id = saved.value.id;
    const songs = [{ title:'New', artist:'Band', youtubeId:'12345678901', category:'Рок', points:20, hints:['a','b','c'], introHint:'a' }];
    const oldClient = saveGameActionSchema.parse({ action:'save', id, title:'Updated', description:'', songs });
    assert.equal((await saveGameSnapshot(db, 'owner', oldClient)).status,200);
    const stored = await pg.query('SELECT music_brief,categories,starting_points FROM game_sets WHERE id=$1',[id]);
    assert.deepEqual(stored.rows[0], { music_brief:'Хиты 2000-х', categories:original.categories, starting_points:500 });
    assert.equal((await saveGameSnapshot(db, 'other', oldClient)).status,403);
    const launch = saveAndStartActionSchema.parse({ ...oldClient, action:'saveAndStart', title:'Latest', startingPoints:700, requestId:'00000000-0000-4000-8000-000000000001' });
    const first = await saveGameSnapshot(db,'owner',launch);
    assert.equal(first.status,201);
    assert.ok('room' in first.value && first.value.room);
    const second = await saveGameSnapshot(db,'owner',launch);
    assert.equal(second.status,200);
    assert.deepEqual(second.value,first.value);
    const conflict = await saveGameSnapshot(db,'owner',{ ...launch, title:'Changed again' });
    assert.equal(conflict.status,409);
    assert.equal((await pg.query('SELECT id FROM rooms')).rows.length,1);
    const result = await pg.query<{state:{songs:{title:string;introHint:string}[];startingPoints:number}}>('SELECT state FROM rooms WHERE id=$1',[first.value.room]);
    assert.equal(result.rows[0].state.songs[0].title,'New');
    assert.equal(result.rows[0].state.songs[0].introHint,'a');
    assert.equal(result.rows[0].state.startingPoints,700);
    const latest = await pg.query('SELECT title,starting_points FROM game_sets WHERE id=$1',[id]);
    assert.deepEqual(latest.rows[0],{title:'Latest',starting_points:700});
    assert.equal((await saveGameSnapshot(db,'other',launch)).status,403);
  } finally { await pg.close(); }
});
