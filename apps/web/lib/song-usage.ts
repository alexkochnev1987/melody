export type SongUsageGame = { id: string; title: string };
type SavedGame = SongUsageGame & {
  owner_id: string | null;
  songs: readonly { youtubeId: string }[];
};

/** Index saved games only; room snapshots and unsaved editor changes are not usage. */
export function indexSongUsage(games: readonly SavedGame[], ownerId?: string) {
  const usage = new Map<string, SongUsageGame[]>();
  if (!ownerId) return usage;

  for (const { id, owner_id, title, songs } of games) {
    if (owner_id !== ownerId) continue;
    const ids = new Set(songs.map(song => song.youtubeId));
    for (const videoId of ids) {
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) continue;
      const game = { id, title };
      const matches = usage.get(videoId);
      if (matches) matches.push(game);
      else usage.set(videoId, [game]);
    }
  }
  return usage;
}
