import { z } from 'zod';
import { safeHintSourceUrl } from './hint-source';

export const hintSourceUrlSchema = z.string().max(2000).refine(value => Boolean(safeHintSourceUrl(value))).nullish();

export const songInput = z.object({
  title: z.string().trim().min(1).max(120),
  artist: z.string().trim().min(1).max(120),
  youtubeId: z.string().regex(/^[\w-]{11}$/),
  points: z.number().int().min(0).max(100000),
  startSeconds: z.number().int().min(0).max(86400).default(0),
  category: z.string().trim().min(1).max(60).default('Разное'),
  hints: z.array(z.string().trim().min(1).max(220)).max(3).default([]),
  introHint: z.string().trim().max(220).default(''),
});

// The source belongs to the single generated hints[0], not to the editable introHint.
export const organizerSongInput = songInput.extend({ hintSourceUrl: hintSourceUrlSchema });

// Saved collections can contain unfinished songs. Rooms still require songInput.
export const draftSongInput = organizerSongInput.extend({
  title: z.string().trim().max(120),
  artist: z.string().trim().max(120),
  youtubeId: z.string().trim().max(40),
});
