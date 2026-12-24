import type { DatabaseClient } from './db';
import { catalogCandidates, fetchLibraryVideoMetadata, insertLibrarySongs, matchesLibrarySong, type Song } from './song-library';

type Db = Pick<DatabaseClient, 'query'>;

export async function importSavedSongs(db: Db, options: {
  apiKey: string; apply: boolean; maxSets: number; after: string;
}, fetchMetadata = fetchLibraryVideoMetadata) {
  let after = options.after;
  let sets = 0;
  let invalidOrDuplicate = 0;
  const byId = new Map<string, Song[]>();
  while (sets < options.maxSets) {
    const n = Math.min(50, options.maxSets - sets);
    const page = await db.query<{ id: string; songs: unknown }>(
      'SELECT id, songs FROM game_sets WHERE id > $1 ORDER BY id LIMIT $2', [after, n],
    );
    for (const set of page.rows) {
      after = set.id;
      sets++;
      const entries = Array.isArray(set.songs) ? set.songs.slice(0, 100) : [];
      for (const raw of entries) {
        const [song] = catalogCandidates([raw]);
        if (!song) { invalidOrDuplicate++; continue; }
        const entries = byId.get(song.youtubeId) ?? [];
        if (entries.length) invalidOrDuplicate++;
        if (!entries.some(other => other.title === song.title && other.artist === song.artist)) {
          entries.push(song);
          byId.set(song.youtubeId, entries);
        }
      }
    }
    if (page.rows.length < n) break;
  }
  let existing = 0, unavailable = 0, mismatch = 0, eligible = 0, added = 0;
  const ids = [...byId.keys()];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const known = await db.query<{ youtube_id: string }>(
      'SELECT youtube_id FROM song_library WHERE youtube_id=ANY($1::text[])', [batch],
    );
    const present = new Set(known.rows.map(row => row.youtube_id));
    existing += present.size;
    const pending = batch.filter(id => !present.has(id));
    if (!pending.length) continue;
    const metadata = await fetchMetadata(pending, options.apiKey);
    const verified: Song[] = [];
    for (const id of pending) {
      const video = metadata.get(id);
      if (!video) { unavailable++; continue; }
      const match = byId.get(id)?.find(song => matchesLibrarySong(song, video));
      if (!match) { mismatch++; continue; }
      verified.push({ youtubeId: id, title: match.title, artist: match.artist });
    }
    eligible += verified.length;
    if (options.apply) added += (await insertLibrarySongs(db, verified)).length;
  }
  return { mode: options.apply ? 'apply' : 'dry-run', sets, uniqueIds: ids.length, invalidOrDuplicate,
    existing, unavailable, mismatch, eligible, added, nextAfter: sets === options.maxSets ? after : null };
}
