import { mergeReviewedHints, type generatedHintsSchema } from './generated-hints';
import type { z } from 'zod';
import type { HintResult } from './hint-stream';

type Song = { title: string; artist: string; category: string };
type PendingSong = Song & { index: number; accepted: (string | null)[] };
type ReviewedSongs = z.infer<typeof generatedHintsSchema>['songs'];
type Review = (songs: PendingSong[], signal: AbortSignal) => Promise<ReviewedSongs>;

export async function generateHintBatch(
  batch: Song[],
  offset: number,
  signal: AbortSignal,
  review: Review,
  onError: (error: unknown) => void = () => {},
): Promise<HintResult[]> {
  const songs = batch.map((song, i) => ({ ...song, index: offset + i }));
  const accepted = new Map<number, (string | null)[]>();
  let pending = songs;
  for (let attempt = 0; attempt < 3 && pending.length && !signal.aborted; attempt++) {
    try {
      const reviewed = await review(pending.map(song => ({
        ...song, accepted: accepted.get(song.index) ?? [null, null, null],
      })), signal);
      for (const song of pending) {
        const matches = reviewed.filter(item => item.index === song.index);
        accepted.set(song.index, mergeReviewedHints(
          accepted.get(song.index) ?? [null, null, null],
          matches.length === 1 ? matches[0].hints : undefined,
          song.title,
          song.artist,
        ));
      }
      pending = pending.filter(song => !accepted.get(song.index)?.every(Boolean));
    } catch (error) {
      onError(error);
    }
  }
  return songs.map(song => {
    const variants = accepted.get(song.index) ?? [];
    const hints = variants.length === 3 && variants.every(Boolean)
      ? variants.filter((hint): hint is string => hint !== null)
      : [];
    return { index: song.index, hints, needsReview: true, ...(!hints.length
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
