import { Pool } from '@neondatabase/serverless';
import { aiWizardSchemaSql, manualEditorSchemaSql } from '../lib/schema';
import { ensureSongLibrarySchema } from '../lib/song-library-schema';

// Vercel runs this after a successful production build and before serving the
// deployment. No credentials are downloaded, printed, or sent to GitHub.
async function main() {
  const environment = process.env.VERCEL_ENV;
  if (environment === 'preview' || environment === 'development') {
    console.log('Skipping production-only Melody migration.');
    return;
  }
  if (environment !== 'production' || (process.env.VERCEL_GIT_COMMIT_REF && process.env.VERCEL_GIT_COMMIT_REF !== 'main')) {
    throw new Error('Production environment and main branch required for this migration.');
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured for the production build.');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('melody-manual-editor-v1'))");
      const baseline = await client.query("SELECT to_regclass('game_sets') IS NOT NULL AND to_regclass('rooms') IS NOT NULL AND to_regclass('ai_usage') IS NOT NULL AND to_regclass('\"user\"') IS NOT NULL AS ready");
      if (baseline.rows[0]?.ready !== true) throw new Error('Existing Melody schema not found; refusing migration.');
      const readinessSql = "SELECT count(*) = 12 AS ready FROM information_schema.columns WHERE table_schema=current_schema() AND ((table_name='game_sets' AND column_name IN ('music_brief','categories','starting_points')) OR (table_name='ai_work_leases' AND column_name IN ('user_id','token','workflow_id','closing','expires_at')) OR (table_name='game_set_starts' AND column_name IN ('user_id','request_id','fingerprint','room_id')))";
      const before = await client.query(readinessSql);
      if (before.rows[0]?.ready !== true) await client.query(manualEditorSchemaSql);
      const after = await client.query(readinessSql);
      if (after.rows[0]?.ready !== true) throw new Error('Manual editor schema verification failed.');
      const wizardReadiness = "SELECT count(*) = 6 AS ready FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='ai_game_drafts' AND column_name IN ('id','owner_id','revision','state','created_at','updated_at')";
      const publicationReadiness = "SELECT count(*) = 7 AS ready FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='ai_game_publications' AND column_name IN ('draft_id','owner_id','revision','launch','set_id','room_id','created_at')";
      const gateReadiness = "SELECT to_regclass('ai_generation_gate') IS NOT NULL AND to_regclass('ai_track_leases') IS NOT NULL AS ready";
      if ((await client.query(wizardReadiness)).rows[0]?.ready !== true || (await client.query(publicationReadiness)).rows[0]?.ready !== true || (await client.query(gateReadiness)).rows[0]?.ready !== true) await client.query(aiWizardSchemaSql);
      if ((await client.query(wizardReadiness)).rows[0]?.ready !== true || (await client.query(publicationReadiness)).rows[0]?.ready !== true || (await client.query(gateReadiness)).rows[0]?.ready !== true) throw new Error('AI wizard schema verification failed.');
      await ensureSongLibrarySchema(client);
      await client.query('COMMIT');
      console.log('Melody manual editor schema verified.');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { client.release(); }
  } finally { await pool.end(); }
}
void main().catch(error => {
  // Avoid printing credentials or raw connection error details.
  console.error('Melody migration failed:', error instanceof Error ? error.name : 'UnknownError');
  process.exitCode = 1;
});
