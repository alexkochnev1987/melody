import type { EditableCategory } from './game-metadata';
import type { HumorStyle } from '../humor-style';
import type { HintResult } from '../hint-stream';
import { songKey } from './song-selection';
import { generatedSongPoints } from './difficulty';
import { musicKey } from './categories';

export type EditorTrack = { title: string; artist: string; youtubeId: string; points: number; startSeconds?: number; category?: string; hints?: string[]; introHint?: string; hintSourceUrl?: string | null };
export type CategoryJob = { category: EditableCategory; count: number; points: number };
export type GenerationSummary = { requested: number; added: number; missingVideos: number; hintsReady: number; errors: string[] };
export type SearchRequest = {
  prompt: string; category: string; categoryBrief: string; count: number;
  existingSongs: { title: string; artist: string; youtubeId?: string }[]; workflowId: string; operationId: string;
};
type SearchSong = { title: string; artist: string; youtubeId: string; points?: number | null };
type HintRequest = { songs: { title: string; artist: string; category: string }[]; style: HumorStyle; humorBrief: string; workflowId: string; operationId?: string };
type Services = {
  search: (input: SearchRequest) => Promise<{ songs: SearchSong[] }>;
  hints: (input: HintRequest, onBatch: (results: HintResult[]) => void) => Promise<void>;
  finish: (workflowId: string) => Promise<void>;
};
type Callbacks = {
  onSongs: (songs: EditorTrack[]) => void;
  onHints: (updates: { index: number; track: EditorTrack; hints: string[]; sourceUrl?: string }[]) => void;
  onProgress: (progress: string) => void;
};

const videoId = /^[A-Za-z0-9_-]{11}$/;
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить действие';

export function countCategory(songs: readonly EditorTrack[], title: string) {
  return songs.filter(song => musicKey(song.category || 'Разное') === musicKey(title)).length;
}
export function categoryTarget(category: EditableCategory, songs: readonly EditorTrack[]) {
  return category.targetCount ?? Math.min(100, countCategory(songs, category.title) + 5);
}

export async function runManualGeneration(
  input: { prompt: string; existing: EditorTrack[]; jobs: CategoryJob[]; style: HumorStyle; humorBrief: string; workflowId: string },
  services: Services,
  callbacks: Callbacks,
): Promise<GenerationSummary> {
  const { prompt, jobs, workflowId, style, humorBrief } = input;
  const summary: GenerationSummary = { requested: jobs.reduce((n, job) => n + job.count, 0), added: 0, missingVideos: 0, hintsReady: 0, errors: [] };
  const tracks = [...input.existing];
  const seen = new Set(tracks.map(songKey));
  const usedVideos = new Set(tracks.filter(track => videoId.test(track.youtubeId)).map(track => track.youtubeId));
  const verified: { index: number; track: EditorTrack }[] = [];
  try {
    for (const [i, job] of jobs.entries()) {
      callbacks.onProgress('Подбор песен: ' + job.category.title + ' (' + (i + 1) + ' из ' + jobs.length + ')');
      try {
        const response = await services.search({
          prompt, category: job.category.title, categoryBrief: job.category.musicBrief, count: job.count, workflowId, operationId: crypto.randomUUID(),
          existingSongs: tracks.filter(song => song.title.trim() && song.artist.trim() && song.title.trim().length <= 120 && song.artist.trim().length <= 120)
            .map(song => ({ title: song.title.trim(), artist: song.artist.trim(), ...(videoId.test(song.youtubeId) ? { youtubeId: song.youtubeId } : {}) })),
        });
        const additions: EditorTrack[] = [];
        for (const item of response.songs) {
          if (additions.length >= job.count || tracks.length + additions.length >= 100) break;
          if (!item.title.trim() || !item.artist.trim() || seen.has(songKey(item))) continue;
          seen.add(songKey(item));
          const id = videoId.test(item.youtubeId) && !usedVideos.has(item.youtubeId) ? item.youtubeId : '';
          if (id) usedVideos.add(id); else summary.missingVideos++;
          const track: EditorTrack = { title: item.title, artist: item.artist, youtubeId: id, category: job.category.title, points: generatedSongPoints(item.points, job.points), startSeconds: 0, hints: [], introHint: '' };
          if (id) verified.push({ index: tracks.length + additions.length, track });
          additions.push(track);
        }
        tracks.push(...additions);
        summary.added += additions.length;
        if (additions.length) callbacks.onSongs(additions);
        if (additions.length < job.count) summary.errors.push(job.category.title + ': найдено ' + additions.length + ' из ' + job.count + ' песен.');
      } catch (error) {
        summary.errors.push(job.category.title + ': ' + errorText(error));
        break; // Keep existing successes; do not make more costly calls after a failed search.
      }
    }
    const completed = new Set<number>();
    for (let offset = 0; offset < verified.length; offset += 30) {
      const batch = verified.slice(offset, offset + 30);
      callbacks.onProgress('Подсказки: ' + completed.size + ' из ' + verified.length);
      try {
        await services.hints({
          workflowId, style, humorBrief,
          songs: batch.map(({ track }) => ({ title: track.title, artist: track.artist, category: track.category || 'Разное' })),
        }, results => {
          const updates: { index: number; track: EditorTrack; hints: string[]; sourceUrl?: string }[] = [];
          for (const result of results) {
            const item = batch[result.index];
            if (!item || result.hints.length !== 1 || completed.has(item.index)) continue;
            completed.add(item.index);
            updates.push({ ...item, hints: result.hints, sourceUrl: result.sourceUrl });
          }
          if (updates.length) callbacks.onHints(updates);
          summary.hintsReady = completed.size;
          callbacks.onProgress('Подсказки: ' + completed.size + ' из ' + verified.length);
        });
      } catch (error) {
        summary.errors.push('Подсказки: ' + errorText(error));
        break;
      }
    }
    if (verified.length > summary.hintsReady) summary.errors.push('Без готовых подсказок: ' + (verified.length - summary.hintsReady) + '. Их можно создать отдельно.');
    return summary;
  } finally {
    try { await services.finish(workflowId); }
    catch (error) { summary.errors.push('Не удалось закрыть AI-генерацию: ' + errorText(error) + '. Блокировка снимется автоматически.'); }
  }
}
