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
