import type { DatabaseClient } from '../db';
import type { CreditPack } from './catalog';

type Tx = Pick<DatabaseClient, 'query'>;
type Purchase = {
  id: string; user_id: string; credits: number; amount_cents: number;
  stripe_session_id: string | null; stripe_payment_intent_id: string | null;
  checkout_url: string | null; paid_at: string | null;
  refunded_cents: number; disputed: boolean; reversed_credits: number; fresh: boolean;
};
const fields = "id,user_id,credits,amount_cents,stripe_session_id,stripe_payment_intent_id,checkout_url,paid_at,refunded_cents,disputed,reversed_credits,created_at > now() - interval '1 hour' AS fresh";

async function initialize(tx: Tx, user: string) {
  const { rows } = await tx.query<{user_id:string}>(
    'INSERT INTO ai_credit_wallets(user_id,balance) VALUES ($1,100) ON CONFLICT DO NOTHING RETURNING user_id',[user]);
  if (rows.length) await tx.query(
    "INSERT INTO ai_credit_ledger(id,user_id,delta,reason) VALUES ('initial:'||$1,$1,100,'initial_grant')",[user]);
}

export async function liveWallet(db: DatabaseClient, user: string) {
  return db.transaction(async tx => {
    await initialize(tx,user);
    const { rows } = await tx.query<{balance:number}>('SELECT balance FROM ai_credit_wallets WHERE user_id=$1',[user]);
    return rows[0].balance;
  });
}

export async function beginLivePurchase(db: DatabaseClient, user: string, id: string, pack: CreditPack) {
  return db.transaction(async tx => {
    await initialize(tx,user);
    await tx.query("INSERT INTO ai_credit_purchases(id,user_id,credits,amount_cents,currency) VALUES($1,$2,$3,$4,'usd') ON CONFLICT DO NOTHING",
      [id,user,pack.credits,pack.cents]);
    const { rows } = await tx.query<Purchase>(`SELECT ${fields} FROM ai_credit_purchases WHERE id=$1 AND user_id=$2 FOR UPDATE`,[id,user]);
    const p=rows[0];
    if (!p || p.credits!==pack.credits || p.amount_cents!==pack.cents || !p.fresh || p.paid_at) return null;
    return p;
  });
}

export async function attachLiveSession(db: DatabaseClient, id: string, user: string, session: string, url: string) {
  const {rows}=await db.query<{id:string}>(`UPDATE ai_credit_purchases SET stripe_session_id=$3,checkout_url=$4
    WHERE id=$1 AND user_id=$2 AND (stripe_session_id IS NULL OR stripe_session_id=$3) RETURNING id`,[id,user,session,url]);
  if(!rows.length)throw new Error('Checkout session binding failed');
}

export type LivePaidSession = {purchaseId:string;sessionId:string;paymentIntentId:string;cents:number;currency:string};
async function applyReversal(tx:Tx,p:Purchase,refundedCents:number,disputed:boolean){
  const refunded=Math.min(p.amount_cents,Math.max(p.refunded_cents,refundedCents));
  const isDisputed=p.disputed||disputed;
  const target=isDisputed?p.credits:Math.floor(p.credits*refunded/p.amount_cents);
  if(target<=p.reversed_credits)return false;
  const delta=target-p.reversed_credits;
  await tx.query("INSERT INTO ai_credit_ledger(id,user_id,delta,reason) VALUES($1,$2,$3,'reversal')",
    [`reversal:${p.id}:${target}`,p.user_id,-delta]);
  await tx.query('UPDATE ai_credit_wallets SET balance=balance-$2 WHERE user_id=$1',[p.user_id,delta]);
  await tx.query('UPDATE ai_credit_purchases SET refunded_cents=$2,disputed=$3,reversed_credits=$4 WHERE id=$1',
    [p.id,refunded,isDisputed,target]);
  return true;
}
export async function fulfillLivePurchase(db:DatabaseClient,s:LivePaidSession):Promise<'credited'|'duplicate'|'unknown'|'mismatch'> {
  return db.transaction(async tx=>{
    const {rows}=await tx.query<Purchase>(`SELECT ${fields} FROM ai_credit_purchases WHERE id=$1 FOR UPDATE`,[s.purchaseId]);
    const p=rows[0];
    if(!p)return 'unknown';
    if(p.stripe_session_id!==s.sessionId||p.amount_cents!==s.cents||s.currency!=='usd'||
      (p.stripe_payment_intent_id&&p.stripe_payment_intent_id!==s.paymentIntentId))return 'mismatch';
    if(p.paid_at)return 'duplicate';
    await tx.query("INSERT INTO ai_credit_ledger(id,user_id,delta,reason) VALUES($1,$2,$3,'purchase')",
      ['purchase:'+p.id,p.user_id,p.credits]);
    await tx.query('UPDATE ai_credit_wallets SET balance=balance+$2 WHERE user_id=$1',[p.user_id,p.credits]);
    await tx.query('UPDATE ai_credit_purchases SET paid_at=now(),stripe_payment_intent_id=$2 WHERE id=$1',[p.id,s.paymentIntentId]);
    const pending=await tx.query<{refunded_cents:number;disputed:boolean}>(
      'DELETE FROM ai_credit_pending_reversals WHERE payment_intent_id=$1 RETURNING refunded_cents,disputed',[s.paymentIntentId]);
    if(pending.rows[0])await applyReversal(tx,p,pending.rows[0].refunded_cents,pending.rows[0].disputed);
    return 'credited';
  });
}

export type LiveReversal = {paymentIntentId:string;refundedCents?:number;disputed?:boolean};
export async function reverseLivePurchase(db:DatabaseClient,r:LiveReversal):Promise<'reversed'|'duplicate'|'unknown'|'pending'> {
  return db.transaction(async tx=>{
    const {rows}=await tx.query<Purchase>(`SELECT ${fields} FROM ai_credit_purchases WHERE stripe_payment_intent_id=$1 FOR UPDATE`,[r.paymentIntentId]);
    const p=rows[0];
    if(!p||!p.paid_at){
      await tx.query(`INSERT INTO ai_credit_pending_reversals(payment_intent_id,refunded_cents,disputed) VALUES($1,$2,$3)
        ON CONFLICT(payment_intent_id) DO UPDATE SET refunded_cents=GREATEST(ai_credit_pending_reversals.refunded_cents,EXCLUDED.refunded_cents),
          disputed=ai_credit_pending_reversals.disputed OR EXCLUDED.disputed`,
        [r.paymentIntentId,r.refundedCents??0,Boolean(r.disputed)]);
      return p?'pending':'unknown';
    }
    return await applyReversal(tx,p,r.refundedCents??0,Boolean(r.disputed))?'reversed':'duplicate';
  });
}
