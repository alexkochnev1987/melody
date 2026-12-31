/** A room may contain both teams and independent players. Player scores retain
 * their original baseline; a team gets exactly one starting balance. */
export type Team = { id: string; name: string; color: string };
export type Participant = { id: string; name: string; score: number; teamId?: string };
export type Competition = { players: Participant[]; teams?: Team[]; startingPoints?: number; auctionEnabled?: boolean };
export const TEAM_COLORS = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#d97706', '#0891b2'] as const;
export function baseline(state: Competition) { return state.auctionEnabled ? state.startingPoints ?? 300 : 0; }
export function competitorKey(state: Competition, playerId: string) {
  const teamId = state.players.find(p => p.id === playerId)?.teamId;
  return teamId && state.teams?.some(t => t.id === teamId) ? `team:${teamId}` : `player:${playerId}`;
}
export function sameCompetitor(state: Competition, a?: string | null, b?: string | null) {
  return !!a && !!b && competitorKey(state, a) === competitorKey(state, b);
}
export function teamFor(state: Competition, playerId?: string | null) {
  return state.teams?.find(t => t.id === state.players.find(p => p.id === playerId)?.teamId);
}
export function contribution(state: Competition, player: Participant) { return player.score - baseline(state); }
export function competitors(state: Competition) {
  const groups = new Map<string, { id: string; name: string; score: number; team?: Team; members: Participant[] }>();
  const byId = new Map(state.teams?.map(team => [team.id,team]));
  for (const p of state.players) {
    const team = p.teamId ? byId.get(p.teamId) : undefined;
    const id = team ? `team:${team.id}` : `player:${p.id}`;
    const existing = groups.get(id);
    if (existing) { existing.score += contribution(state, p); existing.members.push(p); }
    else groups.set(id, { id, name: team?.name ?? p.name, score: p.score, team, members: [p] });
  }
  return [...groups.values()];
}
export function competitorBalance(state: Competition, id: string) {
  return competitors(state).find(p => p.id === competitorKey(state, id))?.score ?? 0;
}
export function competitorLabel(state: Competition, id?: string | null) {
  return teamFor(state, id)?.name ?? state.players.find(p => p.id === id)?.name ?? 'Игрок';
}
export function teamsEditable(state: { status: string; startedAt?: string; teamsLocked?: boolean; currentBid?: unknown; bidHistory?: unknown[]; scoreEvents?: unknown[]; playedSongIds?: unknown[] }) {
  return !state.startedAt && !state.teamsLocked && !state.currentBid && !state.bidHistory?.length && !state.scoreEvents?.length && !state.playedSongIds?.length && ['lobby','bidding','selected'].includes(state.status);
}
