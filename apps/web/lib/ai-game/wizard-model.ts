import { z } from 'zod';
import { categoryNameSchema, categoryBriefSchema, musicKey } from './categories';
import { gameMetadataSchema } from './game-metadata';

export const wizardCategorySchema = z.object({
  title: categoryNameSchema,
  musicBrief: categoryBriefSchema,
  targetCount: z.number().int().min(1).max(30),
  points: z.number().int().min(0).max(100000),
});
export const wizardStateSchema = z.object({
  title: z.string().trim().max(100),
  musicBrief: z.string().trim().max(500),
  categoryCount: z.number().int().min(1).max(10),
  startingPoints: z.number().int().min(1).max(100000),
  categories: z.array(wizardCategorySchema).max(10),
}).superRefine((state, ctx) => {
  if (!gameMetadataSchema.safeParse({ categories: state.categories }).success) {
    ctx.addIssue({ code: 'custom', path: ['categories'], message: 'Категории должны иметь разные названия.' });
  }
  if (state.categories.reduce((total, category) => total + category.targetCount, 0) > 100) {
    ctx.addIssue({ code: 'custom', path: ['categories'], message: 'Не более 100 песен в игре.' });
  }
});
export type WizardState = z.infer<typeof wizardStateSchema>;
export type WizardDraft = { id: string; revision: number; state: WizardState };
export const initialWizardState: WizardState = { title: '', musicBrief: '', categoryCount: 6, startingPoints: 300, categories: [] };
const identity = { id: z.string().uuid(), revision: z.number().int().nonnegative() };
export const wizardActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create') }),
  z.object({ action: z.literal('save'), ...identity, state: wizardStateSchema }),
  z.object({ action: z.literal('categories'), ...identity }),
  z.object({ action: z.literal('delete'), ...identity }),
]);
export type WizardAction = z.infer<typeof wizardActionSchema>;
export function canSuggestCategories(state: WizardState) {
  return state.musicBrief.trim().length >= 5;
}
export function normalizeSuggestions(state: WizardState, suggestions: { title: string; musicBrief: string }[]): WizardState {
  const prior = new Map(state.categories.map(category => [musicKey(category.title), category]));
  const next = suggestions.map(suggestion => {
    const existing = prior.get(musicKey(suggestion.title));
    return { ...suggestion, targetCount: existing?.targetCount ?? 5, points: existing?.points ?? 10 };
  });
  return wizardStateSchema.parse({ ...state, categories: next });
}
