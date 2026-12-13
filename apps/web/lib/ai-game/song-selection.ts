import { z } from 'zod';
import { categoryNameSchema, categoryBriefSchema, musicBriefSchema, musicKey } from './categories';
import { cleanGeneratedCategory } from '../generated-songs';

const identitySchema = z.object({
  title: z.string().trim().min(1).max(120),
  artist: z.string().trim().min(1).max(120),
  youtubeId: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
});
export const songSelectionSchema = z.object({
  prompt: musicBriefSchema,
  count: z.number().int().min(1).max(30),
  category: categoryNameSchema.optional(),
  categoryBrief: categoryBriefSchema.default(''),
  existingSongs: z.array(identitySchema).max(100).default([]),
  workflowId: z.string().uuid().optional(),
  operationId: z.string().uuid().optional(),
}).refine(value => !value.workflowId || Boolean(value.category), { message: 'Выберите категорию' });
export type SongSelection = z.infer<typeof songSelectionSchema>;
export type SongIdentity = z.infer<typeof identitySchema>;
export function songKey(song: Pick<SongIdentity, 'title' | 'artist'>): string {
  return JSON.stringify([musicKey(song.artist), musicKey(song.title)]);
}
export function selectDistinctSongs<T extends { title: string; artist: string; category: string | null }>(
  candidates: readonly T[], input: SongSelection,
): (Omit<T,'title'|'artist'|'category'> & { title: string; artist: string; category: string })[] {
  const seen = new Set(input.existingSongs.map(songKey));
  const result: (Omit<T,'title'|'artist'|'category'> & { title: string; artist: string; category: string })[] = [];
  for (const candidate of candidates) {
    const parsed = identitySchema.safeParse({ title: candidate.title, artist: candidate.artist });
    if (!parsed.success) continue;
    const key = songKey(parsed.data);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ ...candidate, title: parsed.data.title, artist: parsed.data.artist, category: input.category ?? cleanGeneratedCategory(candidate.category) });
    if (result.length >= input.count) break;
  }
  return result;
}
