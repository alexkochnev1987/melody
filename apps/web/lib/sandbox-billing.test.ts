import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { creditPack, sandboxTester } from './billing/catalog.ts';
import { sandboxBillingSchemaSql } from './billing/schema.ts';
import { attachSession, beginPurchase, fulfillSandboxPurchase, wallet } from './billing/store.ts';
import { checkoutOrigin, createSandboxCheckout, readPaidEvent, verifyStripeSignature } from './billing/stripe.ts';
import type { DatabaseClient } from './db.ts';

const id='c1bbcf53-c8dd-4383-98b9-00639b2a7c44';
const sessionId='cs_test_abc123';
const secret='whsec_test_secret';
const paid={purchaseId:id,sessionId,cents:100,currency:'usd'};
const event=JSON.stringify({type:'checkout.session.completed',livemode:false,data:{object:{id:sessionId,object:'checkout.session',livemode:false,mode:'payment',status:'complete',payment_status:'paid',amount_total:100,currency:'usd',client_reference_id:id,metadata:{melody_purchase_id:id}}}});
const header=(body:string,time:number)=>'t='+time+',v1='+createHmac('sha256',secret).update(time+'.'+body).digest('hex');

test('only allowlisted verified testers can access the sandbox',()=>{
  assert.equal(sandboxTester('test@example.com',true,'true',' Test@example.com '),true);
  assert.equal(sandboxTester('test@example.com',false,'true','test@example.com'),false);
  assert.equal(sandboxTester('test@example.com',true,'false','test@example.com'),false);
  assert.equal(sandboxTester('test@example.com',true,'true','other@example.com'),false);
  assert.equal(creditPack(100)?.cents,100);
  assert.equal(creditPack(500)?.cents,500);
  assert.equal(creditPack(1000)?.cents,1000);
  assert.equal(creditPack('100'),undefined);
  assert.equal(creditPack(1),undefined);
});
test('webhook accepts only authentic fresh paid sandbox sessions',()=>{
  assert.equal(verifyStripeSignature(event,header(event,1000),secret,1000),true);
  assert.equal(verifyStripeSignature(event+' ',header(event,1000),secret,1000),false);
  assert.equal(verifyStripeSignature(event,header(event,1000),secret,1301),false);
  assert.equal(verifyStripeSignature(event,header(event,1000),secret,699),false);
  assert.deepEqual(readPaidEvent(event),paid);
  assert.equal(readPaidEvent(event.replace('"paid"','"unpaid"')),null);
  assert.equal(readPaidEvent(event.replace('"livemode":false','"livemode":true')),null);
  assert.equal(readPaidEvent(event.replace('checkout.session.completed','checkout.session.expired')),null);
});
test('checkout uses server-side prices, a fixed origin and test keys only',async()=>{
  const mock:typeof fetch=async (url,options)=>{
    assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');
    const data=options?.body as URLSearchParams;
    assert.equal(data.get('line_items[0][price_data][unit_amount]'),'500');
    assert.equal(data.get('success_url'),'https://melody.example/billing?checkout=success');
    assert.equal(data.get('allowed_payment_method_types[0]'),'card');
    assert.equal(data.has('payment_method_types[0]'),false);
    assert.equal(new Headers(options?.headers).get('Idempotency-Key'),'melody-sandbox-'+id);
    return Response.json({id:sessionId,url:'https://checkout.stripe.com/c/pay/test',livemode:false});
  };
  assert.equal((await createSandboxCheckout('sk_test_example','https://melody.example',id,creditPack(500)!,mock)).id,sessionId);
  await assert.rejects(createSandboxCheckout('sk_live_example','https://melody.example',id,creditPack(500)!,mock));
  assert.equal(checkoutOrigin('https://melody.example/path'),null);
  assert.equal(checkoutOrigin('http://melody.example'),null);
});
test('wallet grants once and paid session fulfills once with strict ownership and amount checks',async()=>{
  const pg=new PGlite();
  try {
    await pg.exec('CREATE TABLE "user"(id text PRIMARY KEY); INSERT INTO "user" VALUES (\'u1\'),(\'u2\');');
    await pg.exec(sandboxBillingSchemaSql);
    const db:DatabaseClient={
      query:async <T>(sql:string,params?:unknown[])=>({rows:(await pg.query<T>(sql,params)).rows}),
      transaction:async <T>(op:(client:Pick<DatabaseClient,'query'>)=>Promise<T>)=>pg.transaction(tx=>op({query:async <R>(sql:string,params?:unknown[])=>({rows:(await tx.query<R>(sql,params)).rows})})),
    };
    assert.equal(await wallet(db,'u1'),100);
    assert.equal(await wallet(db,'u1'),100);
    const pack=creditPack(100)!;
    assert.ok(await beginPurchase(db,'u1',id,pack));
    assert.equal(await beginPurchase(db,'u2',id,pack),null);
    assert.equal(await beginPurchase(db,'u1',id,creditPack(500)!),null);
    assert.equal(await fulfillSandboxPurchase(db,paid),'mismatch');
    await attachSession(db,id,'u1',sessionId,'https://checkout.stripe.com/c/pay/test');
    assert.equal(await fulfillSandboxPurchase(db,{...paid,cents:500}),'mismatch');
    assert.equal(await fulfillSandboxPurchase(db,{...paid,sessionId:'cs_test_other'}),'mismatch');
    assert.equal(await fulfillSandboxPurchase(db,paid),'credited');
    assert.equal(await fulfillSandboxPurchase(db,paid),'duplicate');
    assert.equal(await wallet(db,'u1'),200);
    assert.equal(await wallet(db,'u2'),100);
    const rows=await pg.query<{count:number}>("SELECT count(*)::int AS count FROM ai_sandbox_ledger WHERE user_id='u1'");
    assert.equal(rows.rows[0].count,2);
  } finally { await pg.close(); }
});
