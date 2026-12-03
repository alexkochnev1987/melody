import { z } from 'zod';

// Keep provider-facing schemas free of optional fields and length constraints.
export const generatedSongsSchema = z.object({
  songs: z.array(z.object({
    title: z.string(),
    artist: z.string(),
    youtubeUrl: z.string().nullable(),
    category: z.string().nullable(),
    difficulty: z.number().int().nullable(),
  })),
});

const categoryInput = z.string().trim().min(1).max(60);
export function cleanGeneratedCategory(value: string | null): string {
  const parsed = categoryInput.safeParse(value);
  return parsed.success ? parsed.data : 'Разное';
}
