import { z } from 'zod';

export const categoryNameSchema = z.string().trim().min(1).max(60);
export const categoryBriefSchema = z.string().trim().max(500);
export const musicBriefSchema = z.string().trim().min(5).max(500);

export const categorySuggestionInputSchema = z.object({
  musicBrief: musicBriefSchema,
  count: z.number().int().min(1).max(10).default(6),
  existingCategories: z.array(categoryNameSchema).max(100).default([]),
});

export type CategorySuggestionInput = z.infer<typeof categorySuggestionInputSchema>;

// Provider-facing schema: all properties required, constraints applied locally.
export const generatedCategoriesSchema = z.object({
  categories: z.array(z.object({
    title: z.string(),
    musicBrief: z.string(),
  })),
});

export const categorySuggestionSchema = z.object({
  title: categoryNameSchema,
  musicBrief: categoryBriefSchema.min(5),
});

export type CategorySuggestion = z.infer<typeof categorySuggestionSchema>;

export function musicKey(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

/** Keep valid distinct suggestions only; a short result is explicitly partial. */
export function acceptCategorySuggestions(
  generated: z.infer<typeof generatedCategoriesSchema>,
  input: CategorySuggestionInput,
): { categories: CategorySuggestion[]; missing: number } {
  const seen = new Set(input.existingCategories.map(musicKey));
  const categories: CategorySuggestion[] = [];
  for (const candidate of generated.categories) {
    const parsed = categorySuggestionSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const key = musicKey(parsed.data.title);
    if (seen.has(key)) continue;
    seen.add(key);
    categories.push(parsed.data);
    if (categories.length === input.count) break;
  }
  return { categories, missing: input.count - categories.length };
}
