import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import type { DatabaseClient } from './db.ts';
import { schemaSql } from './schema.ts';
import { initialWizardState, normalizeSuggestions, wizardStateSchema } from './ai-game/wizard-model.ts';
import { createDraft, readDraft, writeDraft, deleteDraft, WizardConflict } from './ai-game/wizard-store.ts';
import { reserveLeaseSql, releaseWorkflowStepSql, deleteClosedWorkflowSql } from './ai-game/admission-queries.ts';

test('wizard configuration validates total songs and category uniqueness', () => {
  const c={ title:'Рок',musicBrief:'Хиты',targetCount:30,points:10 };
  assert.equal(wizardStateSchema.safeParse({...initialWizardState,categories:[c,{...c,title:' рок '}]}).success,false);
  assert.equal(wizardStateSchema.safeParse({...initialWizardState,categories:[c,{...c,title:'2'},{...c,title:'3'},{...c,title:'4'}]}).success,false);
  const next=normalizeSuggestions({...initialWizardState,categories:[{...c,targetCount:7,points:40}]},[{title:'Рок',musicBrief:'Рок-хиты'}]);
  assert.equal(next.categories[0].targetCount,7);
  assert.equal(next.categories[0].points,40);
});
test('draft ownership, optimistic revisions, deletion fencing and parallel accounts',async()=>{
  const pg=await PGlite.create();
  const db:DatabaseClient={
    query:async <T>(sql:string,params?:unknown[])=>({rows:(await pg.query(sql,params)).rows as T[]}),
    transaction:operation=>pg.transaction(tx=>operation({query:async <T>(sql:string,params?:unknown[])=>({rows:(await tx.query(sql,params)).rows as T[]})})),
  };
  try {
    await pg.exec(schemaSql);
    await pg.exec("INSERT INTO \"user\"(id,name,email) VALUES ('a','A','a@example.test'),('b','B','b@example.test')");
    const a=await createDraft(db,'a');
    assert.deepEqual(await createDraft(db,'a'),a);
    const b=await createDraft(db,'b');
    assert.notEqual(a.id,b.id);
    await assert.rejects(writeDraft(db,'b',a.id,a.revision,a.state),WizardConflict);
    const updated=await writeDraft(db,'a',a.id,a.revision,{...a.state,title:'New'});
    assert.equal(updated.revision,1);
    await assert.rejects(writeDraft(db,'a',a.id,a.revision,a.state),WizardConflict);
    assert.deepEqual(await readDraft(db,'a'),updated);
    assert.equal((await db.query(reserveLeaseSql,['a','token',a.id])).rows.length,1);
    await deleteDraft(db,'a',a.id,updated.revision);
    assert.equal(await readDraft(db,'a'),null);
    await assert.rejects(writeDraft(db,'a',a.id,updated.revision,updated.state),WizardConflict);
    await assert.rejects(createDraft(db,'a'),WizardConflict);
    await db.query(releaseWorkflowStepSql,['a','token',a.id]);
    await db.query(deleteClosedWorkflowSql,['a',a.id]);
    const replacement=await createDraft(db,'a');
    assert.notEqual(replacement.id,a.id);
    await assert.rejects(writeDraft(db,'a',a.id,updated.revision,updated.state),WizardConflict);
    assert.deepEqual(await readDraft(db,'a'),replacement);
    assert.deepEqual(await readDraft(db,'b'),b);
  } finally { await pg.close(); }
});
