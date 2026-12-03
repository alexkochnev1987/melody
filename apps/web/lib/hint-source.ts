/** A link for the organizer, never a URL to be fetched by the application. */
export function safeHintSourceUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2000) return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    return url.href.length <= 2000 ? url.href : undefined;
  } catch {
    return;
  }
}

/** Changing the song or re-generating the tone invalidates AI text and its source together. */
export function discardGeneratedHint(song: { hints?: readonly string[]; introHint?: string }) {
  const hint = song.introHint;
  return { hints: [], hintSourceUrl: undefined, introHint: hint && !song.hints?.includes(hint) ? hint : '' };
}
