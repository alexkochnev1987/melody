import { Pool as NeonPool } from '@neondatabase/serverless';
import { Pool as PostgresPool } from 'pg';
import { localDatabaseUrl } from '../lib/local-database';
import { schemaSql } from '../lib/schema';

async function main() {
  const useRemote = process.argv.includes('--remote');
  if (useRemote && !process.env.DATABASE_URL) throw new Error('Set DATABASE_URL for the target database before migration.');
  const pool: { query(sql: string): Promise<unknown>; end(): Promise<void> } = useRemote
    ? new NeonPool({ connectionString: process.env.DATABASE_URL, max: 1 })
    : new PostgresPool({ connectionString: localDatabaseUrl(), max: 1, ssl: false });
  try {
    await pool.query(schemaSql);
    console.log('Melody schema is ready.');
  } finally {
    await pool.end();
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
