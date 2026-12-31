import type { DatabaseClient } from '../db';

type Tx=Pick<DatabaseClient,'query'>;

/** Credit-backed requests are not limited by a shared daily request count.
 * Retain the monthly cost guard and daily telemetry (not admission). */
export async function reserveProviderBudget(tx:Tx,monthlyCents:number):Promise<'monthly'|null>{
  if(!Number.isSafeInteger(monthlyCents)||monthlyCents<100)
    throw new Error('Invalid provider budget configuration');
  const cost=await tx.query<{micro:string}>(`SELECT COALESCE(sum(estimated_cost_micro_usd),0)::text AS micro
    FROM ai_model_usage WHERE created_at>=date_trunc('month',now())`);
  if(Number(cost.rows[0]?.micro??0)>=monthlyCents*10000)return 'monthly';
  await tx.query(`INSERT INTO ai_global_daily_requests(day,requests)
    VALUES(current_date,1) ON CONFLICT(day) DO UPDATE SET requests=ai_global_daily_requests.requests+1`);
  return null;
}
