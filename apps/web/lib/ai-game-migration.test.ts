import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { schemaSql } from './schema.ts';
import { reserveLeaseSql, releaseWorkflowStepSql, finishWorkflowSql, deleteClosedWorkflowSql, reserveQuotaSql } from './ai-game/admission-queries.ts';

test('additive schema migration preserves older games and enforces fenced account admission', async () => {
  const db = await PGlite.create();
  try {
    // Reproduce the old game_sets layout before applying the new schema twice.
    await db.exec(`CREATE TABLE "user" (id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE, "emailVerified" boolean NOT NULL DEFAULT false, image text, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now());
      CREATE TABLE game_sets(id text PRIMARY KEY, owner_id text REFERENCES "user"(id), title text NOT NULL, description text NOT NULL DEFAULT '', songs jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
      INSERT INTO "user"(id,name,email) VALUES ('a','A','a@example.test'), ('b','B','b@example.test');
      INSERT INTO game_sets(id,owner_id,title,songs) VALUES ('old','a','Old','[{"title":"Test"}]');`);
    await db.exec(schemaSql);
    await db.exec(schemaSql);
    const game = await db.query('SELECT title,songs,music_brief,categories,starting_points FROM game_sets WHERE id=$1',['old']);
    assert.deepEqual(game.rows[0], { title:'Old', songs:[{title:'Test'}], music_brief:'', categories:[], starting_points:300 });
    assert.equal((await db.query(reserveLeaseSql,['a','t1','w1'])).rows.length,1);
    assert.equal((await db.query(reserveLeaseSql,['a','t2','w1'])).rows.length,0);
    assert.equal((await db.query(reserveLeaseSql,['b','tb',null])).rows.length,1);
    await db.query(releaseWorkflowStepSql,['a','t1','w1']);
    assert.equal((await db.query(reserveLeaseSql,['a','t2','w2'])).rows.length,0);
    assert.equal((await db.query(reserveLeaseSql,['a','t2','w1'])).rows.length,1);
    await db.query(releaseWorkflowStepSql,['a','t1','w1']);
    assert.equal((await db.query(reserveLeaseSql,['a','t3','w1'])).rows.length,0);
    await db.query(finishWorkflowSql,['a','w1']);
    await db.query(deleteClosedWorkflowSql,['a','w1']);
    assert.equal((await db.query(reserveLeaseSql,['a','t3','w2'])).rows.length,0);
    await db.query(releaseWorkflowStepSql,['a','t2','w1']);
    await db.query(deleteClosedWorkflowSql,['a','w1']);
    assert.equal((await db.query(reserveLeaseSql,['a','t3','w2'])).rows.length,1);
    for(let i=1;i<=100;i++) assert.deepEqual((await db.query(reserveQuotaSql,['a'])).rows,[{requests:i}]);
    assert.equal((await db.query(reserveQuotaSql,['a'])).rows.length,0);
    assert.deepEqual((await db.query(reserveQuotaSql,['b'])).rows,[{requests:1}]);
  } finally { await db.close(); }
});
