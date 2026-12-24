export const songLibrarySchemaSql = `
CREATE TABLE IF NOT EXISTS song_library (
  youtube_id text PRIMARY KEY CHECK (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text NOT NULL,
  artist text NOT NULL,
  verified_at timestamptz NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS game_sets_song_library_owner_idx ON game_sets (owner_id) WHERE owner_id IS NOT NULL;
`;

export async function ensureSongLibrarySchema(db: {
  query(sql: string): Promise<{ rows: { ready?: boolean }[] }>;
}) {
  await db.query(songLibrarySchemaSql);
  const { rows } = await db.query(`
    SELECT to_regclass('song_library') IS NOT NULL
      AND to_regclass('game_sets_song_library_owner_idx') IS NOT NULL
      AND (SELECT count(*) = 5 FROM information_schema.columns
        WHERE table_schema=current_schema() AND table_name='song_library'
          AND column_name IN ('youtube_id','title','artist','verified_at','metadata')) AS ready
  `);
  if (rows[0]?.ready !== true) throw new Error('Song library schema verification failed.');
}
