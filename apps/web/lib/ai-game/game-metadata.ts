import { z } from 'zod';
import { categoryNameSchema, categoryBriefSchema, musicKey } from './categories';

export const editableCategorySchema = z.object({
  title: categoryNameSchema,
  musicBrief: categoryBriefSchema.default(''),
  targetCount: z.number().int().min(1).max(100).optional(),
  points: z.number().int().min(0).max(100000).optional(),
});
export type EditableCategory = z.infer<typeof editableCategorySchema>;

export const gameMetadataSchema = z.object({
  music_brief: z.string().trim().max(500).optional(),
  starting_points: z.number().int().min(1).max(100000).optional(),
  categories: z.array(editableCategorySchema).max(100).superRefine((categories, ctx) => {
    const seen = new Set<string>();
    for (const [index, category] of categories.entries()) {
      const key = musicKey(category.title);
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [index, 'title'], message: 'Категории не должны повторяться' });
      seen.add(key);
    }
  }).optional(),
});

export function mergeCategories(
  saved: readonly EditableCategory[],
  songs: readonly { category?: string }[],
): EditableCategory[] {
  const result = [...saved];
  const seen = new Set(saved.map(c => musicKey(c.title)));
  for (const song of songs) {
    const parsed = categoryNameSchema.safeParse(song.category ?? 'Разное');
    if (!parsed.success || seen.has(musicKey(parsed.data))) continue;
    seen.add(musicKey(parsed.data));
    result.push({ title: parsed.data, musicBrief: '' });
  }
  return result;
}
