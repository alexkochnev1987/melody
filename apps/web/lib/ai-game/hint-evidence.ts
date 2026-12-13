import { publisherSourceUrl } from './hint-evidence-fetch';

type Song = { index: number; title: string; artist: string };
export type Evidence = { url: string; excerpt: string };
export type VerifiedEvidence = Evidence & { context: string };
export type EvidenceCandidate = { index: number; sourceUrl: string; excerpt: string };

export function evidenceFromSearch(
  songs: Song[], candidates: EvidenceCandidate[], sourceUrls: string[],
): Map<number, Evidence> {
  const sources = new Set(sourceUrls.map(publisherSourceUrl).filter(Boolean));
  const result = new Map<number, Evidence>();
  for (const song of songs) {
    const matches = candidates.filter(candidate => candidate.index === song.index);
    if (matches.length !== 1) continue;
    const match = matches[0];
    const url = publisherSourceUrl(match.sourceUrl);
    const excerpt = match.excerpt.trim();
    if (url && sources.has(url) && excerpt.length >= 24 && excerpt.length <= 420) {
      result.set(song.index, { url, excerpt });
    }
  }
  return result;
}

type Pending = Song & { category: string };
type Draft = { index: number; hint: string };
type CheckedSong = Pending & { evidence: VerifiedEvidence };
type Services = {
  search: (songs: Song[], signal: AbortSignal) => Promise<{ candidates: EvidenceCandidate[]; sourceUrls: string[] }>;
  fetchContext: (url: string, excerpt: string, signal: AbortSignal) => Promise<string | undefined>;
  write: (songs: CheckedSong[], signal: AbortSignal) => Promise<Draft[]>;
  verify: (songs: (CheckedSong & { hint: string })[], signal: AbortSignal) => Promise<{ index: number; supported: boolean }[]>;
};

export function createGroundedReviewer({ search, fetchContext, write, verify }: Services) {
  // Successful searches are cached for this request, including searches with
  // no verified evidence. A transient provider failure is not a negative hit.
  const lookedUp = new Map<number, VerifiedEvidence | null>();
  return async (pending: Pending[], signal: AbortSignal): Promise<(Draft & {sourceUrl: string})[]> => {
    const missing = pending.filter(song => !lookedUp.has(song.index));
    if (missing.length && !signal.aborted) {
      const identities = missing.map(({ index, title, artist }) => ({ index, title, artist }));
      const { candidates, sourceUrls } = await search(identities, signal);
      if (signal.aborted) return [];
      for (const song of missing) lookedUp.set(song.index, null);
      const evidence = evidenceFromSearch(identities, candidates, sourceUrls);
      await Promise.all([...evidence].map(async ([index, item]) => {
        if (signal.aborted) return;
        try {
          const context = await fetchContext(item.url, item.excerpt, signal);
          if (context && !signal.aborted) lookedUp.set(index, { ...item, context });
        } catch { /* One inaccessible publisher should not discard other tracks. */ }
      }));
    }

    const grounded = pending.flatMap(song => {
      const evidence = lookedUp.get(song.index);
      return evidence ? [{ ...song, evidence }] : [];
    });
    if (!grounded.length || signal.aborted) return [];
    const drafts = await write(grounded, signal);
    const toVerify = grounded.flatMap(song => {
      const matches = drafts.filter(draft => draft.index === song.index);
      const hint = matches[0]?.hint.trim();
      return matches.length === 1 && hint && hint.length <= 220 ? [{ ...song, hint }] : [];
    });
    if (!toVerify.length || signal.aborted) return [];
    const verdicts = await verify(toVerify, signal);
    if (signal.aborted) return [];
    return toVerify.flatMap(({ index, hint, evidence }) => {
      const matches = verdicts.filter(verdict => verdict.index === index);
      return matches.length === 1 && matches[0].supported === true ? [{ index, hint, sourceUrl: evidence.url }] : [];
    });
  };
}
