/** No estimate is distinct from an estimate of medium difficulty. */
export function pointsForDifficulty(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10
    ? value * 10 : null;
}

/** Bound the category fallback only for newly generated songs, not manual tracks. */
export function generatedSongPoints(value: unknown, fallback = 50): number {
  if (typeof value === 'number' && Number.isInteger(value) &&
    value >= 10 && value <= 100 && value % 10 === 0) return value;
  return Number.isSafeInteger(fallback) ? Math.min(100, Math.max(10, fallback)) : 50;
}
