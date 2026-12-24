import type { DatabaseClient } from './db';
import { songInput } from './song-input';
import { titleLooksRelevant } from './youtube';

type Db = Pick<DatabaseClient, 'query'>;
export type Song = { youtubeId: string; title: string; artist: string };
export type LibrarySong = Song & { metadata: { year?: number | null; genres?: string[]; language?: string | null }; mine: boolean; pending?: boolean };

export function catalogCandidates(value: unknown): Song[] {
  if (!Array.isArray(value)) return [];
  const unique = new Map<string, Song>();
  for (const raw of value.slice(0, 100)) {
    const song = songInput.safeParse(raw);
    if (!song.success) continue;
    const { youtubeId, title, artist } = song.data;
    if (!unique.has(youtubeId)) unique.set(youtubeId, { youtubeId, title, artist });
  }
  return [...unique.values()];
}

type VideoMetadata = { title: string; channel: string };
/** Read video metadata only; do not download or play media. Throws on provider failure. */
export async function fetchLibraryVideoMetadata(ids: readonly string[], key: string, request = fetch): Promise<Map<string, VideoMetadata>> {
  const unique = [...new Set(ids.filter(id => /^[A-Za-z0-9_-]{11}$/.test(id)))];
  const accepted = new Map<string, VideoMetadata>();
  for (let offset = 0; offset < unique.length; offset += 50) {
    const batch = unique.slice(offset, offset + 50);
    const url = new URL('https://www.googleapis.com/youtube/v3/videos');
    url.search = new URLSearchParams({ part: 'status,snippet', id: batch.join(',') }).toString();
    const res = await request(url, { headers: { 'x-goog-api-key': key }, cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error('YouTube metadata unavailable');
    const data = await res.json() as { items?: { id: string; snippet?: { title?: string; channelTitle?: string }; status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string } }[] };
    if (!Array.isArray(data.items)) throw new Error('Invalid YouTube response');
    for (const video of data.items) {
      if (batch.includes(video.id) && video.status?.embeddable === true && video.status.privacyStatus === 'public' && video.status.uploadStatus === 'processed') accepted.set(video.id, { title: video.snippet?.title ?? '', channel: video.snippet?.channelTitle ?? '' });
    }
  }
  return accepted;
}

export async function verifyLibraryVideos(ids: readonly string[], key: string): Promise<Set<string>> {
  return new Set((await fetchLibraryVideoMetadata(ids, key)).keys());
}

export function matchesLibrarySong(song: Song, video: VideoMetadata) {
  return titleLooksRelevant(song.title, video.title)
    && titleLooksRelevant(song.artist, video.title + ' ' + video.channel);
}

export async function insertLibrarySongs(db: Db, verified: Song[]): Promise<Song[]> {
  if (!verified.length) return [];
  return (await db.query<Song>(`
    INSERT INTO song_library (youtube_id,title,artist,verified_at)
    SELECT x."youtubeId", x.title, x.artist, now()
    FROM jsonb_to_recordset($1::jsonb) AS x("youtubeId" text, title text, artist text)
    ON CONFLICT (youtube_id) DO NOTHING
    RETURNING youtube_id AS "youtubeId", title, artist
  `, [JSON.stringify(verified)])).rows;
}

export async function syncSavedSongs(db: Db, owner: string, setId: string, key: string, fetchMetadata = fetchLibraryVideoMetadata): Promise<Song[]> {
  const result = await db.query<{ songs: unknown }>('SELECT songs FROM game_sets WHERE owner_id=$1 AND id=$2', [owner, setId]);
  const candidates = catalogCandidates(result.rows[0]?.songs);
  if (!candidates.length) return [];
  const seen = await db.query<{ youtube_id: string }>(
    "SELECT youtube_id FROM song_library WHERE youtube_id=ANY($1::text[]) AND verified_at > now() - interval '7 days'",
    [candidates.map(s => s.youtubeId)],
  );
  const fresh = new Set(seen.rows.map(s => s.youtube_id));
  const unknown = candidates.filter(s => !fresh.has(s.youtubeId));
  if (!unknown.length) return [];
  const checked = await fetchMetadata(unknown.map(s => s.youtubeId), key);
  const matching = unknown.filter(s => {
    const video = checked.get(s.youtubeId);
    return video && matchesLibrarySong(s, video);
  });
  const invalid = unknown.filter(s => !checked.has(s.youtubeId)).map(s => s.youtubeId);
  // A metadata mismatch isn't an outage or proof that an existing label is wrong.
  if (invalid.length) await db.query("DELETE FROM song_library WHERE youtube_id=ANY($1::text[]) AND verified_at <= now() - interval '7 days'", [invalid]);
  await db.query("UPDATE song_library SET verified_at=now() WHERE youtube_id=ANY($1::text[])", [matching.map(s => s.youtubeId)]);
  return insertLibrarySongs(db, matching);
}

const ownedSongsSql = `
  SELECT DISTINCT ON (s->>'youtubeId') s->>'youtubeId' AS id, s->>'title' AS title, s->>'artist' AS artist
  FROM game_sets g CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(g.songs)='array' THEN g.songs ELSE '[]'::jsonb END
  ) s
  WHERE g.owner_id=$1 AND s->>'youtubeId' ~ '^[A-Za-z0-9_-]{11}$'
    AND length(btrim(s->>'title')) BETWEEN 1 AND 120 AND length(btrim(s->>'artist')) BETWEEN 1 AND 120
  ORDER BY s->>'youtubeId', g.updated_at DESC, g.id, s->>'title', s->>'artist'
`;

export async function searchLibrary(db: Db, owner: string, query: string, mine: boolean, offset: number, year?: number) {
  const escaped = query.replace(/[\\%_]/g, '\\$&');
  const result = await db.query<LibrarySong>(`
    WITH owned AS (${ownedSongsSql}), tracks AS (
      SELECT l.youtube_id AS id, l.title, l.artist, l.metadata, (o.id IS NOT NULL) AS mine, false AS pending
      FROM song_library l LEFT JOIN owned o ON o.id=l.youtube_id
      WHERE NOT $3::boolean OR o.id IS NOT NULL
      UNION ALL
      SELECT o.id, o.title, o.artist, '{}'::jsonb, true, true
      FROM owned o WHERE $3::boolean AND NOT EXISTS (SELECT 1 FROM song_library l WHERE l.youtube_id=o.id)
    )
    SELECT id AS "youtubeId", title, artist, metadata, mine, pending
    FROM tracks
    WHERE (title || ' ' || artist || ' ' || COALESCE(metadata->>'genres', '') || ' ' || COALESCE(metadata->>'language', '')) ILIKE $2
      AND ($5::text IS NULL OR metadata->>'year'=$5)
    ORDER BY lower(title), lower(artist), id LIMIT 21 OFFSET $4
  `, [owner, '%' + escaped + '%', mine, offset, year?.toString() ?? null]);
  return { songs: result.rows.slice(0,20), nextOffset: result.rows.length > 20 ? offset+20 : null };
}

export async function confirmOwnedLibrarySongs(db: Db, owner: string, ids: string[], key?: string, fetchMetadata = fetchLibraryVideoMetadata) {
  if (!ids.length) return { verified: [], unavailable: [], retry: [] };
  const { rows } = await db.query<Song>(`
    WITH owned AS (${ownedSongsSql})
    SELECT id AS "youtubeId", title, artist FROM owned WHERE id=ANY($2::text[])
  `, [owner, ids]);
  const owned = new Map(rows.map(song => [song.youtubeId,song]));
  const candidates = ids.filter(id => owned.has(id));
  const unavailable = ids.filter(id => !owned.has(id));
  if (!key || !candidates.length) return { verified: [], unavailable, retry: candidates };
  try {
    const metadata = await fetchMetadata(candidates,key);
    const verified = candidates.filter(id => {
      const song = owned.get(id), video = metadata.get(id);
      return song && video && matchesLibrarySong(song,video);
    });
    const good = new Set(verified);
    return { verified, unavailable: [...unavailable,...candidates.filter(id => !good.has(id))], retry: [] };
  } catch { return { verified: [], unavailable, retry: candidates }; }
}

export async function confirmLibrarySong(db: Db, id: string, key: string, verify = verifyLibraryVideos) {
  const song = (await db.query<{ fresh: boolean }>(
    "SELECT verified_at > now() - interval '24 hours' AS fresh FROM song_library WHERE youtube_id=$1", [id],
  )).rows[0];
  if (!song) return false;
  if (song.fresh) return true;
  if ((await verify([id], key)).has(id)) {
    await db.query('UPDATE song_library SET verified_at=now() WHERE youtube_id=$1', [id]);
    return true;
  }
  await db.query("DELETE FROM song_library WHERE youtube_id=$1 AND verified_at <= now() - interval '24 hours'", [id]);
  return false;
}

export async function confirmLibrarySongs(db: Db, ids: string[], key?: string, verify = verifyLibraryVideos) {
  const { rows } = await db.query<{ id: string; fresh: boolean }>(
    "SELECT youtube_id AS id, verified_at > now() - interval '24 hours' AS fresh FROM song_library WHERE youtube_id=ANY($1::text[])", [ids],
  );
  const fresh = new Set(rows.filter(row => row.fresh).map(row => row.id));
  const stale = rows.filter(row => !row.fresh).map(row => row.id);
  const known = new Set(rows.map(row => row.id));
  const unavailable = ids.filter(id => !known.has(id));
  const retry: string[] = [];
  if (stale.length) {
    let checked: Set<string> | undefined;
    if (key) try { checked = await verify(stale, key); } catch { /* No negative result on provider failure. */ }
    if (!checked) retry.push(...stale);
    else {
      const confirmed = stale.filter(id => checked.has(id));
      const failed = stale.filter(id => !checked.has(id));
      if (confirmed.length) await db.query('UPDATE song_library SET verified_at=now() WHERE youtube_id=ANY($1::text[])', [confirmed]);
      if (failed.length) await db.query("DELETE FROM song_library WHERE youtube_id=ANY($1::text[]) AND verified_at <= now() - interval '24 hours'", [failed]);
      confirmed.forEach(id => fresh.add(id));
      unavailable.push(...failed);
    }
  }
  return { verified: ids.filter(id => fresh.has(id)), unavailable, retry };
}
