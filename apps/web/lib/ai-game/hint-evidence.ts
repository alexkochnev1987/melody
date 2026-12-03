type Song = { index: number; title: string; artist: string };
export type Evidence = { url: string; excerpt: string };

export type EvidenceCandidate = { index: number; sourceUrl: string; excerpt: string };

function sourceKey(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || (url.pathname === '/' && !url.search)) return;
    url.hash = '';
    return url.href;
  } catch { return undefined; }
}

export function evidenceFromSearch(
  songs: Song[], candidates: EvidenceCandidate[], sourceUrls: string[],
): Map<number, Evidence> {
  const sources = new Set(sourceUrls.map(sourceKey).filter(Boolean));
  const result = new Map<number, Evidence>();
  for (const song of songs) {
    const matches = candidates.filter(candidate => candidate.index === song.index);
    if (matches.length !== 1) continue;
    const match = matches[0];
    const url = sourceKey(match.sourceUrl);
    const excerpt = match.excerpt.trim();
    if (url && sources.has(url) && excerpt.length >= 24 && excerpt.length <= 420) {
      result.set(song.index, { url, excerpt });
    }
  }
  return result;
}

/** No evidence means no generated factual hint, even if an editor returns one. */
export function onlyGroundedSongs<T extends { index: number }>(items: T[], evidence: ReadonlyMap<number, Evidence>): T[] {
  return items.filter(item => evidence.has(item.index));
}

type Pending = Song & { category: string; accepted: (string | null)[] };
type Draft = { index: number; hints: { first: string; second: string; third: string } };
type Services = {
  search: (songs: Song[], signal: AbortSignal) => Promise<{ candidates: EvidenceCandidate[]; sourceUrls: string[] }>;
  write: (songs: (Pending & { evidence: Evidence })[], signal: AbortSignal) => Promise<Draft[]>;
};

export function createGroundedReviewer({ search, write }: Services) {
  // Shared by the two hint workers, scoped to this request. A failed search is
  // not repeated on every wording retry; it can be retried in a new request.
  const lookedUp = new Map<number, Evidence | null>();
  return async (pending: Pending[], signal: AbortSignal): Promise<Draft[]> => {
    const missing = pending.filter(song => !lookedUp.has(song.index));
    if (missing.length && !signal.aborted) {
      for (const song of missing) lookedUp.set(song.index, null);
      const identities = missing.map(({ index, title, artist }) => ({ index, title, artist }));
      const { candidates, sourceUrls } = await search(identities, signal);
      for (const [index, fact] of evidenceFromSearch(identities, candidates, sourceUrls)) {
        lookedUp.set(index, fact);
      }
    }

    const evidence = new Map<number, Evidence>();
    const grounded = pending.flatMap(song => {
      const fact = lookedUp.get(song.index);
      if (!fact) return [];
      evidence.set(song.index, fact);
      return [{ ...song, evidence: fact }];
    });
    if (!grounded.length || signal.aborted) return [];
    return onlyGroundedSongs(await write(grounded, signal), evidence);
  };
}
