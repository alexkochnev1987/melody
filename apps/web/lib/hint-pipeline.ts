import { cleanGeneratedHint, type generatedHintsSchema } from './generated-hints';
import type { z } from 'zod';
import { publisherSourceUrl } from './ai-game/hint-evidence-fetch';
import type { HintResult } from './hint-stream';

type Song = { title: string; artist: string; category: string };
type PendingSong = Song & { index: number };
type ReviewedSongs = (z.infer<typeof generatedHintsSchema>['songs'][number] & { sourceUrl: string })[];
type Review = (songs: PendingSong[], signal: AbortSignal) => Promise<ReviewedSongs>;

export async function generateHintBatch(
  batch: Song[],
  offset: number,
  signal: AbortSignal,
  review: Review,
  onError: (error: unknown) => void = () => {},
): Promise<HintResult[]> {
  const songs = batch.map((song, i) => ({ ...song, index: offset + i }));
  const accepted = new Map<number, { hint: string; sourceUrl: string }>();
  let pending = songs;
  for (let attempt = 0; attempt < 3 && pending.length && !signal.aborted; attempt++) {
    try {
      const reviewed = await review(pending, signal);
      for (const song of pending) {
        const matches = reviewed.filter(item => item.index === song.index);
        if (matches.length !== 1) continue;
        const hint = cleanGeneratedHint(matches[0].hint, song.title, song.artist);
        const sourceUrl = publisherSourceUrl(matches[0].sourceUrl);
        if (hint && sourceUrl) accepted.set(song.index, { hint, sourceUrl });
      }
      pending = pending.filter(song => !accepted.has(song.index));
    } catch (error) {
      onError(error);
    }
  }
  return songs.map(song => {
    const item = accepted.get(song.index);
    return { index: song.index, hints: item ? [item.hint] : [], needsReview: true, ...(item?.sourceUrl ? { sourceUrl: item.sourceUrl } : {}), ...(!item
      ? { warning: 'Нет подходящей подсказки по источникам; попробуйте ещё раз или добавьте вручную' } : {}) };
  });
}

export async function runHintBatches(
  songs: Song[],
  signal: AbortSignal,
  review: Review,
  onBatch: (results: HintResult[]) => void,
  onError: (error: unknown) => void,
): Promise<void> {
  const starts = Array.from({ length: Math.ceil(songs.length / 5) }, (_, i) => i * 5);
  let cursor = 0;
  async function worker() {
    while (cursor < starts.length && !signal.aborted) {
      const offset = starts[cursor++];
      onBatch(await generateHintBatch(songs.slice(offset, offset + 5), offset, signal, review, onError));
    }
  }
  await Promise.all([worker(), worker()]);
}
