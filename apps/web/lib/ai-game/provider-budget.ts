import type { DatabaseClient } from '../db';

type Tx=Pick<DatabaseClient,'query'>;

export async function reserveProviderBudget(tx:Tx,monthlyCents:number,dailyLimit:number):Promise<'monthly'|'daily'|null>{
  if(!Number.isSafeInteger(monthlyCents)||monthlyCents<100||!Number.isSafeInteger(dailyLimit)||dailyLimit<1)
    throw new Error('Invalid provider budget configuration');
  const cost=await tx.query<{micro:string}>(`SELECT COALESCE(sum(estimated_cost_micro_usd),0)::text AS micro
    FROM ai_model_usage WHERE created_at>=date_trunc('month',now())`);
  if(Number(cost.rows[0]?.micro??0)>=monthlyCents*10000)return 'monthly';
  const global=await tx.query<{requests:number}>(`INSERT INTO ai_global_daily_requests(day,requests)
    VALUES(current_date,1) ON CONFLICT(day) DO UPDATE SET requests=ai_global_daily_requests.requests+1
    WHERE ai_global_daily_requests.requests<$1 RETURNING requests`,[dailyLimit]);
  return global.rows.length?null:'daily';
}
