import { z } from 'zod';

// Validate length and spoilers after decoding the provider's structured output.
export const generatedHintsSchema = z.object({
  songs: z.array(z.object({
    index: z.number().int(),
    hint: z.string(),
  })),
});

const hintText = z.string().trim().min(1).max(220);
const normalize = (text: string) => text.toLocaleLowerCase('ru').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function cleanGeneratedHint(value: unknown, title: string, artist: string): string | null {
  const parsed = hintText.safeParse(value);
  if (!parsed.success || !/[а-яё]/iu.test(parsed.data)) return null;
  const normalized = normalize(parsed.data);
  const secrets = [title, artist].map(normalize).filter(text => text.length >= 3);
  return secrets.some(secret => normalized.includes(secret)) ? null : parsed.data;
}
