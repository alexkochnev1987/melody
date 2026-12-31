import type { DatabaseClient } from '../db';

type Tx=Pick<DatabaseClient,'query'>;
type Operation={id:string;user_id:string;kind:string;request_hash:string;reserved:number;settled:number|null;result:unknown;lease_token:string;lease_until:string};

export class CreditError extends Error {
  constructor(message:string,public readonly status:number){super(message);}
}

async function releaseExpired(tx:Tx,user:string){
  const {rows}=await tx.query<Operation>(`SELECT * FROM ai_credit_operations
    WHERE user_id=$1 AND settled IS NULL AND lease_until<now() FOR UPDATE`,[user]);
  for(const op of rows){
    await tx.query('UPDATE ai_credit_wallets SET balance=balance+$2 WHERE user_id=$1',[user,op.reserved]);
    await tx.query("INSERT INTO ai_credit_ledger(id,user_id,delta,reason) VALUES($1,$2,$3,'release')",
      [`release:${op.id}:${op.lease_token}`,user,op.reserved]);
    await tx.query('UPDATE ai_credit_operations SET settled=0,updated_at=now() WHERE id=$1',[op.id]);
  }
}

export async function recoverExpiredCredits(db:DatabaseClient,user:string){
  await db.transaction(async tx=>{await releaseExpired(tx,user);});
}

export type CreditReservation={kind:'reserved';token:string}|{kind:'complete';result:unknown};
export async function completedCreditOperation(db:DatabaseClient,user:string,id:string):Promise<unknown|undefined>{
  const {rows}=await db.query<{settled:number|null;result:unknown}>(
    'SELECT settled,result FROM ai_credit_operations WHERE id=$1 AND user_id=$2',[id,user]);
  return rows[0]?.settled!==null&&rows[0]?.result!=null?rows[0]?.result:undefined;
}
export async function reserveCredits(db:DatabaseClient,user:string,id:string,kind:string,requestHash:string,count:number):Promise<CreditReservation>{
  if(!Number.isSafeInteger(count)||count<=0||count>100)throw new CreditError('Некорректная стоимость генерации.',400);
  return db.transaction(async tx=>{
    const grant=await tx.query<{user_id:string}>(
      'INSERT INTO ai_credit_wallets(user_id,balance) VALUES($1,100) ON CONFLICT DO NOTHING RETURNING user_id',[user]);
    if(grant.rows.length)await tx.query(
      "INSERT INTO ai_credit_ledger(id,user_id,delta,reason) VALUES('initial:'||$1,$1,100,'initial_grant')",[user]);
    await releaseExpired(tx,user);
    const existing=await tx.query<Operation>('SELECT * FROM ai_credit_operations WHERE id=$1 FOR UPDATE',[id]);
    const op=existing.rows[0];
    if(op){
      if(op.user_id!==user||op.kind!==kind||op.request_hash!==requestHash||op.reserved!==count)
        throw new CreditError('Этот запрос уже используется для другой операции.',409);
      if(op.settled!==null&&op.result!=null)return {kind:'complete',result:op.result};
      if(op.settled===null)throw new CreditError('Генерация ещё выполняется.',409);
    }
    const token=crypto.randomUUID();
    const wallet=await tx.query<{balance:number}>(`UPDATE ai_credit_wallets SET balance=balance-$2
      WHERE user_id=$1 AND balance >= $2 RETURNING balance`,[user,count]);
    if(!wallet.rows.length)throw new CreditError('Недостаточно кредитов. Пополните баланс.',402);
    await tx.query("INSERT INTO ai_credit_ledger(id,user_id,delta,reason) VALUES($1,$2,$3,'reservation')",
      [`reserve:${id}:${token}`,user,-count]);
    if(op)await tx.query(`UPDATE ai_credit_operations SET settled=NULL,result=NULL,lease_token=$2,
      lease_until=now()+interval '10 minutes',updated_at=now() WHERE id=$1`,[id,token]);
    else await tx.query(`INSERT INTO ai_credit_operations(id,user_id,kind,request_hash,reserved,lease_token,lease_until)
      VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes')`,[id,user,kind,requestHash,count,token]);
    return {kind:'reserved',token};
  });
}

export async function settleCredits(db:DatabaseClient,user:string,id:string,token:string,used:number,result:unknown):Promise<void>{
  await db.transaction(tx=>settleCreditsInTransaction(tx,user,id,token,used,result));
}

export async function settleCreditsInTransaction(tx:Tx,user:string,id:string,token:string,used:number,result:unknown):Promise<void>{
    const {rows}=await tx.query<Operation>('SELECT * FROM ai_credit_operations WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,user]);
    const op=rows[0];
    if(!op||op.lease_token!==token||op.settled!==null)throw new CreditError('Операция уже завершена.',409);
    if(!Number.isSafeInteger(used)||used<0||used>op.reserved)throw new CreditError('Некорректное списание кредитов.',500);
    const refund=op.reserved-used;
    if(refund){
      await tx.query('UPDATE ai_credit_wallets SET balance=balance+$2 WHERE user_id=$1',[user,refund]);
      await tx.query("INSERT INTO ai_credit_ledger(id,user_id,delta,reason) VALUES($1,$2,$3,'release')",
        [`release:${id}:${token}`,user,refund]);
    }
    await tx.query('UPDATE ai_credit_operations SET settled=$3,result=$4,updated_at=now() WHERE id=$1 AND user_id=$2',
      [id,user,used,JSON.stringify(result)]);
}
