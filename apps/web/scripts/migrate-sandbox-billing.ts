import { Pool } from '@neondatabase/serverless';
import { sandboxBillingSchemaSql } from '../lib/billing/schema';
async function main(){
  if(!process.env.DATABASE_URL)throw new Error('Set DATABASE_URL for the intended database');
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
  try { await pool.query(sandboxBillingSchemaSql); console.log('Sandbox billing schema is ready.'); }
  finally {await pool.end();}
}
void main().catch(error=>{console.error(error instanceof Error?error.name:'Migration failed');process.exitCode=1;});
