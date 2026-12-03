import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import type { DatabaseClient } from './db.ts';
import { schemaSql } from './schema.ts';
import { createGame, applyCommand } from './game.ts';
import { manageRoom } from './room-management.ts';

test('only the owner can resume or delete; resume preserves progress, deletion removes room references but not the game set', async () => {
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
    const songs = [{ id: 'song', title: 'Song', artist: 'Artist', youtubeId: 'abcdefghijk', points: 10 }];
    const state = applyCommand(createGame('ABC123', songs, 'owner'), {
      type: 'join', id: 'join', playerId: 'player', name: 'Guest',
    });
    await db.query('INSERT INTO rooms(id,host_token,state) VALUES ($1,$2,$3)', ['ABC123','secret',JSON.stringify(state)]);
    await db.query('INSERT INTO rooms(id,host_token,state) VALUES ($1,$2,$3)', ['ABC124','another',JSON.stringify(createGame('ABC124', songs, 'owner'))]);
    await db.query("INSERT INTO room_players(room_id,token,player_id) VALUES ('ABC123','guest','player')");
    await db.query("INSERT INTO game_set_starts(user_id,request_id,fingerprint,room_id) VALUES ('owner','request','fingerprint','ABC123')");
    await db.query("INSERT INTO ai_game_publications(draft_id,owner_id,revision,launch,set_id,room_id) VALUES ('draft','owner',1,true,'starter-hits','ABC123')");
    assert.equal((await manageRoom(db, 'other', 'ABC123', 'resume')).status, 404);
    assert.equal((await manageRoom(db, 'other', 'ABC123', 'delete')).status, 404);
    assert.deepEqual(await manageRoom(db, 'owner', 'ABC123', 'resume'), { status: 200, value: { room: 'ABC123', token: 'secret' } });
    assert.deepEqual((await db.query('SELECT state FROM rooms WHERE id=$1',['ABC123'])).rows[0], { state });
    await assert.rejects(manageRoom(db, 'owner', 'ABC123', 'delete', async () => { throw new Error('rollback'); }));
    assert.equal((await db.query('SELECT * FROM room_players')).rows.length, 1);
    let notified = false;
    assert.equal((await manageRoom(db, 'owner', 'ABC123', 'delete', async (_tx, deleted) => { notified = deleted.id === 'ABC123'; })).status, 200);
    assert.equal(notified, true);
    assert.equal((await manageRoom(db, 'owner', 'ABC123', 'resume')).status, 404);
    assert.equal((await db.query('SELECT * FROM room_players')).rows.length, 0);
    assert.equal((await db.query('SELECT * FROM game_set_starts')).rows.length, 0);
    assert.deepEqual((await db.query('SELECT room_id FROM ai_game_publications')).rows, [{ room_id: null }]);
    assert.equal((await db.query("SELECT id FROM game_sets WHERE id='starter-hits'")).rows.length, 1);
    assert.deepEqual((await db.query('SELECT id FROM rooms')).rows, [{ id: 'ABC124' }]);
  } finally { await pg.close(); }
});
