import { Pool } from '@neondatabase/serverless';
import { importSavedSongs } from '../lib/song-library-import';

async function main() {
  const values = process.argv.slice(2);
  if (values.some(value => value !== '--apply' && !value.startsWith('--limit=') && !value.startsWith('--after='))) {
    throw new Error('Unsupported argument');
  }
  const maxSets = Number(values.find(value => value.startsWith('--limit='))?.slice(8) ?? 100);
  if (!Number.isInteger(maxSets) || maxSets < 1 || maxSets > 200) throw new Error('Limit must be 1–200');
  const apiKey = process.env.YOUTUBE_API_KEY;
  const connectionString = process.env.DATABASE_URL;
  if (!apiKey || !connectionString) throw new Error('DATABASE_URL and YOUTUBE_API_KEY are required');
  const apply = values.includes('--apply');
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect().catch(async error => { await pool.end(); throw error; });
  try {
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SET LOCAL statement_timeout='10s'");
    const result = await importSavedSongs({
      query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await client.query(sql, params)).rows as T[] }),
    }, { apiKey, apply, maxSets, after: values.find(value => value.startsWith('--after='))?.slice(8) ?? '' });
    await client.query('COMMIT');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { client.release(); await pool.end(); }
}

void main().catch(error => {
  console.error('Song library import failed:', error instanceof Error ? error.name : 'UnknownError');
  process.exitCode = 1;
});
