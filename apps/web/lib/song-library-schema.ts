export const songLibrarySchemaSql = `
CREATE TABLE IF NOT EXISTS song_library (
  youtube_id text PRIMARY KEY CHECK (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text NOT NULL,
  artist text NOT NULL,
  verified_at timestamptz NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS game_sets_song_library_owner_idx ON game_sets (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS song_library_sort_idx ON song_library (lower(title), lower(artist), youtube_id);

CREATE OR REPLACE FUNCTION melody_song_library_categories(tracks jsonb)
RETURNS TABLE (youtube_id text, category text) LANGUAGE sql IMMUTABLE AS $$
  SELECT DISTINCT track->>'youtubeId',
    CASE WHEN jsonb_typeof(track->'category') = 'string'
      AND length(btrim(track->>'category')) BETWEEN 1 AND 60
      THEN btrim(track->>'category') ELSE 'Разное' END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(tracks) = 'array' THEN tracks ELSE '[]'::jsonb END) AS track
  WHERE track->>'youtubeId' ~ '^[A-Za-z0-9_-]{11}$'
$$;

DO $$
BEGIN
  IF to_regclass('song_library_categories') IS NULL THEN
    LOCK TABLE game_sets IN SHARE ROW EXCLUSIVE MODE;
    CREATE TABLE song_library_categories (
      game_set_id text NOT NULL REFERENCES game_sets(id) ON DELETE CASCADE,
      youtube_id text NOT NULL,
      category text NOT NULL,
      PRIMARY KEY (game_set_id, youtube_id, category)
    );
    INSERT INTO song_library_categories (game_set_id, youtube_id, category)
    SELECT g.id, c.youtube_id, c.category
    FROM game_sets g CROSS JOIN LATERAL melody_song_library_categories(g.songs) c;
  END IF;
END
$$;
CREATE INDEX IF NOT EXISTS song_library_categories_song_idx ON song_library_categories (youtube_id, lower(category), game_set_id);
CREATE INDEX IF NOT EXISTS song_library_categories_name_idx ON song_library_categories (lower(category), game_set_id, youtube_id);

CREATE OR REPLACE FUNCTION melody_sync_song_library_categories()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM song_library_categories WHERE game_set_id = NEW.id;
  INSERT INTO song_library_categories (game_set_id, youtube_id, category)
  SELECT NEW.id, youtube_id, category FROM melody_song_library_categories(NEW.songs);
  RETURN NEW;
END
$$;

CREATE OR REPLACE TRIGGER melody_song_library_categories_insert
AFTER INSERT ON game_sets FOR EACH ROW EXECUTE FUNCTION melody_sync_song_library_categories();
CREATE OR REPLACE TRIGGER melody_song_library_categories_update
AFTER UPDATE OF songs ON game_sets FOR EACH ROW WHEN (OLD.songs IS DISTINCT FROM NEW.songs)
EXECUTE FUNCTION melody_sync_song_library_categories();
`;

export async function ensureSongLibrarySchema(db: {
  query(sql: string): Promise<{ rows: { ready?: boolean }[] }>;
}) {
  await db.query(songLibrarySchemaSql);
  const { rows } = await db.query(`
    SELECT to_regclass('song_library') IS NOT NULL
      AND to_regclass('song_library_categories') IS NOT NULL
      AND to_regclass('game_sets_song_library_owner_idx') IS NOT NULL
      AND (SELECT count(*) = 5 FROM information_schema.columns
        WHERE table_schema=current_schema() AND table_name='song_library'
          AND column_name IN ('youtube_id','title','artist','verified_at','metadata')) AS ready
  `);
  if (rows[0]?.ready !== true) throw new Error('Song library schema verification failed.');
}
