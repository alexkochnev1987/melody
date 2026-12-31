import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {creditPack} from './billing/catalog.ts';
import {liveBillingSchemaSql} from './billing/live-schema.ts';
import {liveWallet,beginLivePurchase,attachLiveSession,fulfillLivePurchase,reverseLivePurchase} from './billing/live-store.ts';
import {reserveCredits,settleCredits,CreditError} from './billing/credit-operations.ts';
import {createLiveCheckout,readLiveStripeEvent} from './billing/live-stripe.ts';
import {isLiveStripeKey} from './billing/live-config.ts';
import {reserveProviderBudget} from './ai-game/provider-budget.ts';
import type {DatabaseClient} from './db.ts';

const id='c1bbcf53-c8dd-4383-98b9-00639b2a7c44';
const op='3da55915-d898-4c44-8052-504a3de45a21';
const sessionId='cs_live_abc123';
const intent='pi_abc123';
const paid={purchaseId:id,sessionId,paymentIntentId:intent,cents:100,currency:'usd'};
const event=(type:string,object:unknown)=>JSON.stringify({type,livemode:true,data:{object}});

test('live Checkout uses live keys and server prices',async()=>{
  const mock:typeof fetch=async(url,options)=>{
    assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');
    const body=options?.body as URLSearchParams;
    assert.equal(body.get('line_items[0][price_data][unit_amount]'),'100');
    assert.equal(body.get('allowed_payment_method_types[0]'),'card');
    assert.equal(body.get('payment_intent_data[metadata][melody_purchase_id]'),id);
    assert.equal(new Headers(options?.headers).get('Idempotency-Key'),'melody-live-'+id);
    return Response.json({id:sessionId,url:'https://checkout.stripe.com/c/pay/live',livemode:true});
  };
  assert.equal((await createLiveCheckout('sk_live_example','https://melody.example',id,creditPack(100)!,mock)).id,sessionId);
  assert.equal((await createLiveCheckout('rk_live_example','https://melody.example',id,creditPack(100)!,mock)).id,sessionId);
  for(const key of ['sk_test_example','rk_test_example','pk_live_example','rk_live_','']) {
    assert.equal(isLiveStripeKey(key),false);
    await assert.rejects(createLiveCheckout(key,'https://melody.example',id,creditPack(100)!,mock));
  }
  assert.equal(isLiveStripeKey(undefined),false);
  assert.equal(isLiveStripeKey('sk_live_example'),true);
  assert.equal(isLiveStripeKey('rk_live_example'),true);
});

test('live webhook ignores unpaid sessions and recognizes reversals',()=>{
  const object={id:sessionId,object:'checkout.session',livemode:true,mode:'payment',status:'complete',payment_status:'paid',
    amount_total:100,currency:'usd',payment_intent:intent,client_reference_id:id,metadata:{melody_purchase_id:id}};
  assert.deepEqual(readLiveStripeEvent(event('checkout.session.completed',object)),{kind:'paid',session:paid});
  assert.equal(readLiveStripeEvent(event('checkout.session.completed',{...object,payment_status:'unpaid'})),null);
  assert.deepEqual(readLiveStripeEvent(event('charge.refunded',{object:'charge',livemode:true,payment_intent:intent,amount_refunded:100})),
    {kind:'reversal',reversal:{paymentIntentId:intent,refundedCents:100}});
  assert.deepEqual(readLiveStripeEvent(event('charge.dispute.created',{object:'dispute',livemode:true,payment_intent:intent})),
    {kind:'reversal',reversal:{paymentIntentId:intent,disputed:true}});
  assert.equal(readLiveStripeEvent(event('checkout.session.completed',{...object,livemode:false})),null);
});

test('real wallet grants once, credits once, reserves atomically and reverses refunds',async()=>{
  const pg=new PGlite();
  try{
    await pg.exec('CREATE TABLE "user"(id text PRIMARY KEY); INSERT INTO "user" VALUES (\'u1\'),(\'u2\');');
    await pg.exec(liveBillingSchemaSql);
    const db:DatabaseClient={
      query:async<T>(sql:string,params?:unknown[])=>({rows:(await pg.query<T>(sql,params)).rows}),
      transaction:async<T>(run:(tx:Pick<DatabaseClient,'query'>)=>Promise<T>)=>pg.transaction(tx=>run({query:async<R>(sql:string,params?:unknown[])=>({rows:(await tx.query<R>(sql,params)).rows})})),
    };
    assert.equal(await liveWallet(db,'u1'),100);
    assert.equal(await liveWallet(db,'u1'),100);
    assert.ok(await beginLivePurchase(db,'u1',id,creditPack(100)!));
    assert.equal(await beginLivePurchase(db,'u2',id,creditPack(100)!),null);
    await attachLiveSession(db,id,'u1',sessionId,'https://checkout.stripe.com/c/pay/live');
    assert.equal(await fulfillLivePurchase(db,{...paid,cents:500}),'mismatch');
    assert.equal(await fulfillLivePurchase(db,paid),'credited');
    assert.equal(await fulfillLivePurchase(db,paid),'duplicate');
    assert.equal(await liveWallet(db,'u1'),200);
    const hold=await reserveCredits(db,'u1',op,'songs','requesthash',30);
    assert.equal(hold.kind,'reserved');
    if(hold.kind!=='reserved')throw new Error('Expected reservation');
    assert.equal(await liveWallet(db,'u1'),170);
    await assert.rejects(reserveCredits(db,'u1',op,'songs','requesthash',30),CreditError);
    await settleCredits(db,'u1',op,hold.token,2,{songs:['a','b']});
    assert.equal(await liveWallet(db,'u1'),198);
    assert.deepEqual(await reserveCredits(db,'u1',op,'songs','requesthash',30),{kind:'complete',result:{songs:['a','b']}});
    const retryId='ea4a94b6-9bf8-4a2d-bdaf-a8e3ccf26e0c';
    const retry=await reserveCredits(db,'u1',retryId,'hints','retryhash',1);
    if(retry.kind!=='reserved')throw new Error('Expected reservation');
    await settleCredits(db,'u1',retryId,retry.token,0,null);
    const again=await reserveCredits(db,'u1',retryId,'hints','retryhash',1);
    assert.equal(again.kind,'reserved');
    if(again.kind==='reserved')await settleCredits(db,'u1',retryId,again.token,0,null);
    assert.equal(await reverseLivePurchase(db,{paymentIntentId:intent,refundedCents:100}),'reversed');
    assert.equal(await reverseLivePurchase(db,{paymentIntentId:intent,refundedCents:100}),'duplicate');
    assert.equal(await liveWallet(db,'u1'),98);
    const ledger=await pg.query<{count:number}>("SELECT count(*)::int AS count FROM ai_credit_ledger WHERE user_id='u1'");
    assert.equal(ledger.rows[0].count,9);
  }finally{await pg.close();}
});

test('refund delivered before checkout completion cannot leave credited funds behind',async()=>{
  const pg=new PGlite();
  try{
    await pg.exec('CREATE TABLE "user"(id text PRIMARY KEY); INSERT INTO "user" VALUES (\'u1\');');
    await pg.exec(liveBillingSchemaSql);
    const db:DatabaseClient={
      query:async<T>(sql:string,params?:unknown[])=>({rows:(await pg.query<T>(sql,params)).rows}),
      transaction:async<T>(run:(tx:Pick<DatabaseClient,'query'>)=>Promise<T>)=>pg.transaction(tx=>run({query:async<R>(sql:string,params?:unknown[])=>({rows:(await tx.query<R>(sql,params)).rows})})),
    };
    assert.ok(await beginLivePurchase(db,'u1',id,creditPack(100)!));
    await attachLiveSession(db,id,'u1',sessionId,'https://checkout.stripe.com/c/pay/live');
    assert.equal(await reverseLivePurchase(db,{paymentIntentId:intent,refundedCents:100}),'unknown');
    assert.equal(await fulfillLivePurchase(db,paid),'credited');
    assert.equal(await liveWallet(db,'u1'),100);
    assert.equal(await reverseLivePurchase(db,{paymentIntentId:intent,refundedCents:100}),'duplicate');
  }finally{await pg.close();}
});

test('daily count no longer blocks paid AI calls; monthly cost guard remains',async()=>{
  const pg=new PGlite();
  try{
    await pg.exec('CREATE TABLE "user"(id text PRIMARY KEY);');
    await pg.exec(liveBillingSchemaSql);
    const tx={query:async<T>(sql:string,params?:unknown[])=>({rows:(await pg.query<T>(sql,params)).rows})};
    await pg.query('INSERT INTO ai_global_daily_requests(day,requests) VALUES(current_date,20)');
    assert.equal(await reserveProviderBudget(tx,1000),null);
    assert.equal(await reserveProviderBudget(tx,1000),null);
    assert.equal((await pg.query<{requests:number}>('SELECT requests FROM ai_global_daily_requests')).rows[0].requests,22);
    await pg.query(`INSERT INTO ai_model_usage(id,kind,model,pricing_version,usage,web_search_calls,estimated_cost_micro_usd)
      VALUES($1,'test','gpt-5.4-mini','2026-12-13','{}',0,10000000)`,[crypto.randomUUID()]);
    assert.equal(await reserveProviderBudget(tx,1000),'monthly');
  }finally{await pg.close();}
});
