export type HintUpdate = {
  index: number;
  title: string;
  artist: string;
  youtubeId: string;
  hints: string[];
  introHint?: string;
  hintSourceUrl?: string | null;
};

/** Returns a new songs array with ONLY the specified hints changed.
 * Optimistic identity check prevents applying a stale index after a song reorder.
 */
export function replaceSongHints<T extends { title: string; artist: string; youtubeId: string; hints?: string[]; introHint?: string; hintSourceUrl?: string | null }>(
  songs: T[],
  updates: HintUpdate[],
): T[] {
  if (new Set(updates.map(item => item.index)).size !== updates.length) {
    throw new Error('Одна песня указана несколько раз');
  }
  const copy = songs.map(song => ({ ...song }));
  for (const update of updates) {
    const current = copy[update.index];
    if (!current ||
      current.title !== update.title ||
      current.artist !== update.artist ||
      current.youtubeId !== update.youtubeId) {
      throw new Error('Список песен изменился. Обновите игру перед сохранением подсказок');
    }
    const unchanged = current.hints?.length === 1 && current.hints[0] === update.hints[0];
    const hintSourceUrl = update.hints.length === 1
      ? update.hintSourceUrl ?? (update.hintSourceUrl === undefined && unchanged ? current.hintSourceUrl : undefined)
      : undefined;
    copy[update.index] = { ...current, hints: [...update.hints], ...(hintSourceUrl !== undefined || current.hintSourceUrl !== undefined ? { hintSourceUrl } : {}),
      ...(update.introHint !== undefined ? { introHint: update.introHint } : {}) };
  }
  return copy;
}
