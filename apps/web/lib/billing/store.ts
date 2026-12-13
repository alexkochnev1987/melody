import type { DatabaseClient } from '../db';
import type { CreditPack } from './catalog';
type Tx = Pick<DatabaseClient, 'query'>;
type Purchase = { id: string; user_id: string; credits: number; amount_cents: number; stripe_session_id: string | null; checkout_url: string | null; paid_at: string | null; fresh: boolean };
const fields = "id,user_id,credits,amount_cents,stripe_session_id,checkout_url,paid_at,created_at > now() - interval '1 hour' AS fresh";

async function initialize(tx: Tx, user: string) {
  const grant = await tx.query<{user_id:string}>(`INSERT INTO ai_sandbox_wallets(user_id,balance) VALUES ($1,100) ON CONFLICT DO NOTHING RETURNING user_id`,[user]);
  if (grant.rows.length) await tx.query(`INSERT INTO ai_sandbox_ledger(id,user_id,delta,reason) VALUES ('initial:'||$1,$1,100,'initial_grant')`,[user]);
}
export async function wallet(db: DatabaseClient, user: string) {
  return db.transaction(async tx => {
    await initialize(tx,user);
    const { rows } = await tx.query<{balance:number}>(`SELECT balance FROM ai_sandbox_wallets WHERE user_id=$1`,[user]);
    return rows[0].balance;
  });
}
export async function beginPurchase(db: DatabaseClient, user: string, id: string, pack: CreditPack) {
  return db.transaction(async tx => {
    await initialize(tx,user);
    await tx.query(`INSERT INTO ai_sandbox_purchases(id,user_id,credits,amount_cents) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[id,user,pack.credits,pack.cents]);
    const {rows} = await tx.query<Purchase>(`SELECT ${fields} FROM ai_sandbox_purchases WHERE id=$1 AND user_id=$2 FOR UPDATE`,[id,user]);
    const p = rows[0];
    if (!p || p.credits !== pack.credits || !p.fresh || p.paid_at) return null;
    return p;
  });
}
export async function attachSession(db: DatabaseClient, id: string, user: string, session: string, url: string) {
  const {rows} = await db.query<{id:string}>(`UPDATE ai_sandbox_purchases SET stripe_session_id=$3,checkout_url=$4
    WHERE id=$1 AND user_id=$2 AND (stripe_session_id IS NULL OR stripe_session_id=$3) RETURNING id`,[id,user,session,url]);
  if (!rows.length) throw new Error('Checkout session binding failed');
}
export type PaidSession = { purchaseId: string; sessionId: string; cents: number; currency: string };
export async function fulfillSandboxPurchase(db: DatabaseClient, session: PaidSession): Promise<'credited'|'duplicate'|'unknown'|'mismatch'> {
  return db.transaction(async tx => {
    const {rows} = await tx.query<Purchase>(`SELECT ${fields} FROM ai_sandbox_purchases WHERE id=$1 FOR UPDATE`,[session.purchaseId]);
    const p = rows[0];
    if (!p) return 'unknown';
    if (p.stripe_session_id !== session.sessionId || p.amount_cents !== session.cents || session.currency !== 'usd') return 'mismatch';
    if (p.paid_at) return 'duplicate';
    await tx.query(`INSERT INTO ai_sandbox_ledger(id,user_id,delta,reason) VALUES ($1,$2,$3,'purchase')`,['purchase:'+p.id,p.user_id,p.credits]);
    await tx.query(`UPDATE ai_sandbox_wallets SET balance=balance+$2 WHERE user_id=$1`,[p.user_id,p.credits]);
    await tx.query(`UPDATE ai_sandbox_purchases SET paid_at=now() WHERE id=$1`,[p.id]);
    return 'credited';
  });
}
