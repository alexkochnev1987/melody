import { Pool } from '@neondatabase/serverless';
import { liveBillingSchemaSql } from '../lib/billing/live-schema';

async function main(){
  if(!process.env.DATABASE_URL)throw new Error('Set DATABASE_URL for the intended database');
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
  try {await pool.query(liveBillingSchemaSql);console.log('Live billing schema is ready.');}
  finally {await pool.end();}
}
void main().catch(error=>{console.error(error instanceof Error?error.name:'Migration failed');process.exitCode=1;});
