import 'server-only';
import { database } from '../db';

type UsageResult={usage:{inputTokens?:number;outputTokens?:number};steps:readonly {toolCalls:readonly {toolName:string}[]}[]};

export async function recordModelUsage(kind:string,result:UsageResult){
  try{
    const searches=result.steps.reduce((count,step)=>count+step.toolCalls.filter(tool=>tool.toolName==='web_search').length,0);
    // USD 0.75/M input, USD 4.50/M output, USD 0.01 per web search.
    // Ignore cached-input discounts so the guard errs on the expensive side.
    const microUsd=Math.ceil((result.usage.inputTokens??0)*0.75+(result.usage.outputTokens??0)*4.5+searches*10000);
    await (await database()).query(`INSERT INTO ai_model_usage(id,kind,model,pricing_version,usage,web_search_calls,estimated_cost_micro_usd)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [crypto.randomUUID(),kind,'gpt-5.4-mini','2026-12-13',JSON.stringify(result.usage),searches,microUsd]);
  }catch(error){
    console.error('AI usage telemetry failed:',error instanceof Error?error.name:'UnknownError');
  }
}
